import { readVectorTokens } from './read-vector.js';
import { tokenizeVerilog, VerilogError } from './read-verilog.js';
import { isKeyword } from './verilog-keywords.js';

const primitives = new Set(['and', 'or', 'xor', 'nand', 'nor', 'not']);
const operators = new Set(['&', '^', '|']);
const decimal = /^(0|[1-9][0-9]{0,4})$/;
const at = (token, text) => ({ ...token, text });

function fail(code, token, message) {
  throw new VerilogError(code, token, message);
}

function bounded(value, token) {
  if (!Number.isInteger(value) || value < 0 || value > 65535)
    fail('PARAMETER_RANGE', token, 'expected an integer in 0..65535');
  return value;
}

// Parse the module definitions exactly once. References in the body must bind
// locally, even when a parent happens to declare a net with the same name.
function definitions(tokens) {
  let cursor = 0;
  const modules = new Map();
  const peek = () => tokens[cursor];
  const take = () => tokens[cursor++];
  const accept = (text) => peek().text === text && take();
  function expect(text) {
    return accept(text) || fail('SYNTAX', peek(), 'expected ' + text);
  }
  function identifier() {
    const token = peek();
    if (!/^[a-zA-Z_][a-zA-Z_0-9$]*$/.test(token.text) || isKeyword(token.text))
      fail('IDENTIFIER', token, 'expected a simple non-keyword identifier');
    if (token.text.length > 128)
      fail('HIERARCHY_LIMIT', token, 'identifier exceeds 128 characters');
    return take();
  }

  while (peek().text) {
    const start = expect('module');
    const name = identifier();
    if (modules.has(name.text)) fail('DUPLICATE_MODULE', name, 'duplicate module ' + name.text);
    const parameters = new Map();
    const signals = new Set();
    const names = new Set();
    const ports = [],
      wires = [],
      body = [];

    function declare() {
      const id = identifier();
      if (names.has(id.text)) fail('DUPLICATE_NAME', id, 'duplicate name ' + id.text);
      names.add(id.text);
      return id;
    }

    // Only simple size expressions. Parameters in a default must precede it.
    function constant() {
      const terms = [];
      const first = peek();
      do {
        const subtract = terms.length > 0 && take().text === '-';
        const term = peek();
        if (decimal.test(term.text)) bounded(Number(term.text), term);
        else if (!parameters.has(term.text))
          fail('INVALID_PARAMETER', term, 'expected a decimal or a declared parameter');
        terms.push({ subtract, token: take() });
        if (terms.length > 16) fail('HIERARCHY_LIMIT', term, 'too many terms in size expression');
      } while (peek().text === '+' || peek().text === '-');
      return { ...first, terms, endOffset: tokens[cursor - 1].endOffset };
    }

    function range(select = false) {
      if (peek().text !== '[') return [];
      const result = [take(), constant()];
      if (!select || peek().text === ':') result.push(expect(':'), constant());
      result.push(expect(']'));
      return result;
    }

    function signal(direction, shape) {
      const id = declare();
      signals.add(id.text);
      return { id, direction, shape };
    }

    function reference() {
      const id = identifier();
      if (!signals.has(id.text)) fail('IMPLICIT_NET', id, 'undeclared net ' + id.text);
      return [{ ...id, signal: true }, ...range(true)];
    }

    function bindings(parameter) {
      const result = new Map();
      expect('(');
      do {
        const dot = expect('.');
        const key = identifier();
        if (result.has(key.text)) fail('DUPLICATE_BINDING', key, 'duplicate binding ' + key.text);
        expect('(');
        const value = parameter ? constant() : /^[0-9]/.test(peek().text) ? [take()] : reference();
        const end = expect(')');
        result.set(key.text, { dot, key, value, end });
      } while (accept(','));
      expect(')');
      return result;
    }

    if (accept('#')) {
      expect('(');
      do {
        if (!parameters.size || peek().text === 'parameter') {
          expect('parameter');
          accept('integer');
        }
        const id = declare();
        expect('=');
        parameters.set(id.text, constant());
      } while (accept(','));
      expect(')');
    }
    expect('(');
    let direction, shape;
    do {
      if (peek().text === 'input' || peek().text === 'output') {
        direction = take();
        accept('wire');
        shape = range();
      } else if (!direction) fail('PORT_DIRECTION', peek(), 'expected input or output');
      ports.push(signal(direction, shape));
    } while (accept(','));
    if (!ports.some((p) => p.direction.text === 'output'))
      fail('MISSING_OUTPUT', name, 'expected an output port');
    expect(')');
    expect(';');

    while (peek().text !== 'endmodule') {
      if (peek().text === 'wire') {
        const wire = take();
        const shape = range();
        do wires.push(signal(wire, shape));
        while (accept(','));
        expect(';');
      } else if (peek().text === 'assign') {
        const statement = [take(), ...reference(), expect('=')];
        // Check expression syntax in every definition. Precedence and widths
        // are resolved by the vector pass only in the selected instance tree.
        let depth = 0,
          operand = true;
        while (peek().text !== ';') {
          const t = peek();
          if (operand) {
            if (t.text === '(' || t.text === '~') {
              if (t.text === '(' && ++depth > 128) fail('DEPTH_LIMIT', t, 'expression too deep');
              statement.push(take());
              continue;
            }
            if (/^[0-9]/.test(t.text)) {
              if (!/^[1-9][0-9]*'[bB][01]+$/.test(t.text))
                fail('UNSUPPORTED_LITERAL', t, 'expected sized binary literal');
              statement.push(take());
            } else statement.push(...reference());
            operand = false;
          } else if (t.text === ')' && depth > 0) {
            depth--;
            statement.push(take());
          } else if (operators.has(t.text)) {
            operand = true;
            statement.push(take());
          } else fail('SYNTAX', t, 'expected operator or end of assignment');
        }
        if (depth || operand) fail('SYNTAX', peek(), 'incomplete expression');
        statement.push(expect(';'));
        body.push({ statement });
      } else if (primitives.has(peek().text)) {
        const op = take();
        if (peek().text !== '(') declare();
        const statement = [op, expect('('), ...reference(), expect(','), ...reference()];
        if (op.text !== 'not') statement.push(expect(','), ...reference());
        statement.push(expect(')'), expect(';'));
        body.push({ statement });
      } else {
        const type = identifier();
        const overrides = accept('#') ? bindings(true) : new Map();
        const id = declare();
        const connections = bindings(false);
        const end = expect(';');
        body.push({ type, overrides, id, connections, end });
      }
    }
    modules.set(name.text, { start, name, parameters, ports, wires, body, end: take() });
  }
  return modules;
}

function evaluate(expr, env) {
  let value = 0;
  for (const { subtract, token } of expr.terms) {
    const n = env.get(token.text) ?? Number(token.text);
    value = bounded(subtract ? value - n : value + n, token);
  }
  return value;
}

// Flatten only the explicitly selected top. Give every child port a private
// wire and use directional assigns at the boundary. This lets readVectorTokens
// check widths and bit order before readScalarTokens collapses aliases.
export function readHierarchy(source, { top, parameters = {} } = {}) {
  const tokens = tokenizeVerilog(source, { ranges: true, hierarchy: true });
  const modules = definitions(tokens);
  const root = modules.get(top);
  if (!root) fail('UNKNOWN_TOP', tokens[0], 'expected the name of a declared top module');
  if (
    !parameters ||
    typeof parameters !== 'object' ||
    ![null, Object.prototype].includes(Object.getPrototypeOf(parameters))
  )
    fail('INVALID_PARAMETER', root.name, 'expected a record of top parameters');
  const settings = new Map(Object.entries(parameters));
  for (const [key, value] of settings) {
    if (!root.parameters.has(key)) fail('UNKNOWN_PARAMETER', root.name, 'unknown parameter ' + key);
    bounded(value, root.name);
  }

  const flat = [],
    instances = [];
  const active = new Set();
  let count = 0;
  function emit(path, ...sequence) {
    if (flat.length + sequence.length > 64_000)
      fail('HIERARCHY_LIMIT', sequence[0], 'flattened token count exceeds 64000');
    for (const token of sequence) flat.push({ ...token, instancePath: path });
  }

  function expand(mod, path, overrides, site) {
    const start = site?.type ?? mod.start;
    if (active.has(mod)) fail('RECURSIVE_MODULE', start, 'recursive instance ' + path);
    if (instances.length >= 256 || active.size >= 32 || path.length > 512)
      fail('HIERARCHY_LIMIT', start, 'too many instances or too deep an instance path');
    active.add(mod);
    const env = new Map(),
      names = new Map();
    for (const [id, expr] of mod.parameters) {
      env.set(id, overrides.get(id) ?? evaluate(expr, env));
      if (env.size > 128) fail('HIERARCHY_LIMIT', expr, 'too many module parameters');
    }
    const info = {
      path,
      module: mod.name.text,
      parameters: Object.fromEntries(env),
      line: start.line,
      column: start.column,
      offset: start.offset,
      endOffset: (site ?? mod).end.endOffset,
    };
    instances.push(info);

    function resolved(token) {
      if (token.terms) return at(token, String(evaluate(token, env)));
      if (token.signal) return at(token, names.get(token.text));
      return token;
    }
    function declare({ id, direction, shape }, port) {
      // Public port names cannot contain '$' in the vector frontend.
      const name = port ? id.text : '_$h' + ++count;
      names.set(id.text, name);
      emit(path, port ? direction : at(direction, 'wire'), ...shape.map(resolved), at(id, name));
      if (!port) emit(path, at(id, ';'));
    }
    if (!site) emit(path, mod.start, mod.name, at(mod.name, '('));
    for (const [i, port] of mod.ports.entries()) {
      if (!site && i) emit(path, at(port.id, ','));
      declare(port, !site);
    }
    if (!site) emit(path, at(mod.name, ')'), at(mod.name, ';'));
    for (const wire of mod.wires) declare(wire, false);
    info.signals = Object.fromEntries(names);

    for (const item of mod.body) {
      if (item.statement) {
        for (const token of item.statement) emit(path, resolved(token));
        continue;
      }
      const child = modules.get(item.type.text);
      if (!child) fail('UNKNOWN_MODULE', item.type, 'unknown module ' + item.type.text);
      const params = new Map();
      for (const [id, { key, value }] of item.overrides) {
        if (!child.parameters.has(id)) fail('UNKNOWN_PARAMETER', key, 'unknown parameter ' + id);
        params.set(id, evaluate(value, env));
      }
      const childNames = expand(child, path + '.' + item.id.text, params, item);
      for (const { direction, id } of child.ports) {
        const connection = item.connections.get(id.text);
        if (!connection) fail('MISSING_PORT', item.id, 'missing named port ' + id.text);
        const { dot, key, value, end } = connection;
        const input = direction.text === 'input';
        if (!input && !value[0].signal)
          fail('OUTPUT_TARGET', value[0], 'expected a net for output ' + id.text);
        const pin = [at({ ...key, endOffset: end.endOffset }, childNames.get(id.text))];
        const actual = value.map(resolved);
        const [lhs, rhs] = input ? [pin, actual] : [actual, pin];
        emit(path, at(dot, 'assign'), ...lhs, at(key, '='), ...rhs, at(end, ';'));
      }
      if (item.connections.size !== child.ports.length)
        fail('UNKNOWN_PORT', item.id, 'unknown named port on ' + item.id.text);
    }
    active.delete(mod);
    return names;
  }

  expand(root, top, settings);
  emit(top, root.end, tokens.at(-1));
  return { ...readVectorTokens(flat), instances };
}
