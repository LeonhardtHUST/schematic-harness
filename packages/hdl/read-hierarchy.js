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
    const genvars = new Set();
    const counters = new Set();
    const scopes = [];
    const ports = [],
      wires = [],
      body = [];

    function declare() {
      const id = identifier();
      if (names.has(id.text)) fail('DUPLICATE_NAME', id, 'duplicate name ' + id.text);
      names.add(id.text);
      scopes.at(-1)?.push(id.text);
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
        else if (!parameters.has(term.text) && !counters.has(term.text))
          fail(
            'INVALID_PARAMETER',
            term,
            'expected a decimal, declared parameter or active genvar',
          );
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

    // Check the loop shape before expansion. A previously declared genvar
    // can be reused by sibling loops. Inline genvars have loop-local scope.
    function loop() {
      const start = expect('for');
      expect('(');
      const inline = accept('genvar');
      const variable = identifier();
      const counter = variable.text;
      if ((inline ? names.has(counter) : !genvars.has(counter)) || counters.has(counter))
        fail('INVALID_GENVAR', variable, 'expected a declared, inactive genvar');
      if (inline) names.add(counter);
      expect('=');
      const first = constant();
      expect(';');
      expect(counter);
      const op = peek();
      if (!['<', '<=', '>', '>='].includes(op.text))
        fail('GENERATE_CONDITION', op, 'expected a bound on the genvar');
      take();
      const limit = constant();
      expect(';');
      expect(counter);
      expect('=');
      expect(counter);
      const step = op.text.startsWith('<') ? 1 : -1;
      if (!accept(step === 1 ? '+' : '-') || !accept('1'))
        fail('GENERATE_STEP', peek(), 'expected unit step towards bound');
      expect(')');
      expect('begin');
      expect(':');
      const label = declare();
      if (scopes.length >= 32) fail('HIERARCHY_LIMIT', start, 'generate nesting exceeds 32');
      scopes.push([]);
      counters.add(counter);
      const local = { wires: [], body: [] };
      while (peek().text !== 'end') {
        if (peek().text === 'for') local.body.push(loop());
        else parseItem(local);
      }
      if (!local.body.length) fail('EMPTY_GENERATE', peek(), 'empty generate body');
      const end = take();
      counters.delete(counter);
      if (inline) names.delete(counter);
      for (const name of scopes.pop()) {
        names.delete(name);
        signals.delete(name);
      }
      return {
        loop: true,
        start,
        label,
        counter,
        first,
        limit,
        step,
        inclusive: op.text.length === 2,
        ...local,
        end,
      };
    }

    function parseItem({ wires, body }) {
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

    function declareCounters() {
      expect('genvar');
      do genvars.add(declare().text);
      while (accept(','));
      expect(';');
    }

    while (peek().text !== 'endmodule') {
      if (peek().text === 'genvar') declareCounters();
      else if (peek().text === 'for') body.push(loop());
      else if (accept('generate')) {
        while (peek().text === 'genvar') declareCounters();
        do body.push(loop());
        while (peek().text === 'for');
        expect('endgenerate');
      } else parseItem({ wires, body });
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
  const tokens = tokenizeVerilog(source, { ranges: true, hierarchy: true, generate: true });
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
    instances = [],
    generate = [];
  const active = new Set();
  let count = 0;
  function emit(path, ...sequence) {
    if (flat.length + sequence.length > 64_000)
      fail('HIERARCHY_LIMIT', sequence[0], 'flattened token count exceeds 64000');
    for (const token of sequence) flat.push({ ...token, instancePath: path });
  }

  function expand(mod, path, overrides, site, connections) {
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
    if (connections) info.connections = connections;
    instances.push(info);

    function resolved(token) {
      if (token.terms) return at(token, String(evaluate(token, env)));
      if (token.signal) return at(token, names.get(token.text));
      return token;
    }
    function declare({ id, direction, shape }, port, scope = path) {
      // Public port names cannot contain '$' in the vector frontend.
      const name = port ? id.text : '_$h' + ++count;
      names.set(id.text, name);
      emit(scope, port ? direction : at(direction, 'wire'), ...shape.map(resolved), at(id, name));
      if (!port) emit(scope, at(id, ';'));
    }
    if (!site) emit(path, mod.start, mod.name, at(mod.name, '('));
    for (const [i, port] of mod.ports.entries()) {
      if (!site && i) emit(path, at(port.id, ','));
      declare(port, !site);
    }
    if (!site) emit(path, at(mod.name, ')'), at(mod.name, ';'));
    for (const wire of mod.wires) declare(wire, false);
    info.signals = Object.fromEntries(names);

    function unroll(item, parent) {
      const { counter, step, label, start, inclusive, end } = item;
      const first = evaluate(item.first, env),
        limit = evaluate(item.limit, env);
      const iterations = step * (limit - first) + Number(inclusive);
      if (iterations <= 0)
        fail('EMPTY_GENERATE', start, 'zero iterations are outside the supported subset');
      if (generate.length + iterations > 256)
        fail('HIERARCHY_LIMIT', start, 'more than 256 generated blocks');
      for (let ordinal = 0; ordinal < iterations; ordinal++) {
        const index = first + ordinal * step;
        const block = parent + '.' + label.text + '[' + index + ']';
        // Nested loops can consume the remaining global budget.
        if (generate.length >= 256 || block.length > 512)
          fail('HIERARCHY_LIMIT', start, 'too many generated blocks or too long a path');
        env.set(counter, index);
        const local = Object.create(null);
        const saved = new Map();
        for (const wire of item.wires) {
          const id = wire.id.text;
          saved.set(id, names.get(id));
          declare(wire, false, block);
          local[id] = names.get(id);
        }
        generate.push({
          path: block,
          counter,
          index,
          ordinal,
          first,
          limit,
          step,
          inclusive,
          signals: { ...local },
          line: start.line,
          column: start.column,
          offset: start.offset,
          endOffset: end.endOffset,
        });
        elaborate(item.body, block);
        for (const [id, outer] of saved) {
          if (outer === undefined) names.delete(id);
          else names.set(id, outer);
        }
      }
      env.delete(counter);
    }

    function elaborate(items, scope) {
      for (const item of items) {
        if (item.loop) {
          unroll(item, scope);
          continue;
        }
        if (item.statement) {
          for (const token of item.statement) emit(scope, resolved(token));
          continue;
        }
        const child = modules.get(item.type.text);
        if (!child) fail('UNKNOWN_MODULE', item.type, 'unknown module ' + item.type.text);
        const params = new Map();
        for (const [id, { key, value }] of item.overrides) {
          if (!child.parameters.has(id)) fail('UNKNOWN_PARAMETER', key, 'unknown parameter ' + id);
          params.set(id, evaluate(value, env));
        }
        // Record evaluated connections inside generated scopes in addition to
        // the unchanged source spans. Top-level aliases can collapse during
        // scalar lowering and cannot be recovered from the gate list alone.
        const bindings = scope.includes('[') ? {} : undefined;
        const childNames = expand(child, scope + '.' + item.id.text, params, item, bindings);
        for (const { direction, id } of child.ports) {
          const connection = item.connections.get(id.text);
          if (!connection) fail('MISSING_PORT', item.id, 'missing named port ' + id.text);
          const { dot, key, value, end } = connection;
          const input = direction.text === 'input';
          if (!input && !value[0].signal)
            fail('OUTPUT_TARGET', value[0], 'expected a net for output ' + id.text);
          const pin = [at({ ...key, endOffset: end.endOffset }, childNames.get(id.text))];
          const actual = value.map(resolved);
          if (bindings) {
            const ref = value[0];
            const selection = value.filter((t) => t.terms).map((t) => evaluate(t, env));
            const binding = {
              ...(ref.signal ? { signal: ref.text, selection } : { literal: ref.text }),
              line: dot.line,
              column: dot.column,
              offset: dot.offset,
              endOffset: end.endOffset,
            };
            Object.defineProperty(bindings, id.text, { value: binding, enumerable: true });
          }
          const [lhs, rhs] = input ? [pin, actual] : [actual, pin];
          emit(scope, at(dot, 'assign'), ...lhs, at(key, '='), ...rhs, at(end, ';'));
        }
        if (item.connections.size !== child.ports.length)
          fail('UNKNOWN_PORT', item.id, 'unknown named port on ' + item.id.text);
      }
    }
    elaborate(mod.body, path);
    active.delete(mod);
    return names;
  }

  expand(root, top, settings);
  emit(top, root.end, tokens.at(-1));
  return { ...readVectorTokens(flat), instances, ...(generate.length ? { generate } : {}) };
}
