import { LogicIRError, topologicalNodes } from '../logic/index.js';
import { isKeyword } from './verilog-keywords.js';

export class VerilogError extends Error {
  constructor(code, { line, column, offset, instancePath }, message) {
    super(`${line}:${column} ${message}`);
    Object.assign(this, { name: 'VerilogError', code, line, column, offset });
    if (instancePath) this.instancePath = instancePath;
  }
}

function fail(code, location, message) {
  throw new VerilogError(code, location, message);
}

function span(start, end = start) {
  const result = {
    line: start.line,
    column: start.column,
    offset: start.offset,
    endOffset: end.endOffset,
  };
  if (start.instancePath) result.instancePath = start.instancePath;
  return result;
}

// Keep positions in the original text. Comments cannot splice identifiers.
// Match multi-character operators before their prefixes (e.g. ^~ is XNOR).
export function tokenizeVerilog(
  source,
  { ranges = false, hierarchy = false, sequential = false, generate = false } = {},
) {
  let line = 1,
    column = 1,
    offset = 0;
  const tokens = [];
  const position = () => ({ line, column, offset });
  if (typeof source !== 'string') fail('INVALID_SOURCE', position(), 'expected Verilog text');
  if (source.length > 1_048_576) fail('SOURCE_LIMIT', position(), 'source too long');
  const lexeme =
    /[ \t\f\r\n]+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|[a-zA-Z_][a-zA-Z0-9_$]*|[0-9][0-9a-zA-Z_'?]*|~\^|\^~|~&|~\||&&|\|\||[~&|^=(),;?:[\]]/y;
  while (offset < source.length) {
    lexeme.lastIndex = offset;
    let text = lexeme.exec(source)?.[0];
    if (
      hierarchy &&
      generate &&
      ['=', '!'].includes(source[offset]) &&
      source[offset + 1] === '='
    ) {
      text = source[offset] + '=';
      lexeme.lastIndex = offset + 2;
    }
    if (sequential && ranges && source[offset] === "'" && /[01]/.test(source[offset + 1])) {
      text = source.slice(offset, offset + 2);
      lexeme.lastIndex = offset + 2;
    }
    if (!text && hierarchy && '#.+-'.includes(source[offset])) {
      text = source[offset];
      lexeme.lastIndex = offset + 1;
    }
    if (!text && hierarchy && generate && '<>'.includes(source[offset])) {
      text = source[offset] + (source[offset + 1] === '=' ? '=' : '');
      lexeme.lastIndex = offset + text.length;
    }
    if (!text && sequential && ('@!'.includes(source[offset]) || source.startsWith('<=', offset))) {
      text = source[offset] === '<' ? '<=' : source[offset];
      lexeme.lastIndex = offset + text.length;
    }
    if (!text || (!ranges && (text === '[' || text === ']'))) {
      if (source.startsWith('/*', offset)) fail('SYNTAX', position(), 'unterminated block comment');
      fail('UNSUPPORTED_TOKEN', position(), 'unsupported token ' + source[offset]);
    }
    if (text.startsWith('/')) {
      if (/\btranslate_(off|on)\b/i.test(text))
        fail('UNSUPPORTED_DIRECTIVE', position(), 'conditional synthesis comment');
    } else if (!/^[ \t\f\r\n]/.test(text)) {
      if (tokens.length >= 120_000) fail('SOURCE_LIMIT', position(), 'too many tokens');
      tokens.push({ ...position(), text, endOffset: lexeme.lastIndex });
    }
    while (offset < lexeme.lastIndex) {
      const ch = source[offset++];
      if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && source[offset] === '\n') offset++;
        line++;
        column = 1;
      } else column++;
    }
  }
  tokens.push({ ...position(), text: '', endOffset: offset });
  return tokens;
}

const binary = new Map([
  ['&', ['and', 3]],
  ['^', ['xor', 2]],
  ['|', ['or', 1]],
]);
const primitives = new Set(['not', 'and', 'or', 'xor', 'nand', 'nor']);

/** One ANSI Verilog-2005 scalar module. No preprocessing, synthesis or execution. */
export function readVerilog(source) {
  return readScalarTokens(tokenizeVerilog(source));
}

// The optional vector pass preserves original positions on every expanded token.
export function readScalarTokens(tokens) {
  let index = 0;
  const peek = () => tokens[index];
  function accept(text) {
    if (peek().text !== text) return false;
    index++;
    return true;
  }
  function expect(text) {
    if (!accept(text)) fail('SYNTAX', peek(), 'expected ' + text);
  }
  function identifier() {
    const token = peek();
    if (!/^[a-zA-Z_]/.test(token.text) || isKeyword(token.text))
      fail('IDENTIFIER', token, 'expected a simple non-keyword identifier');
    index++;
    return token;
  }

  const signals = new Map(),
    instances = new Set(),
    origins = new Map();
  const nodes = [],
    ports = [],
    aliases = new Map();
  function declare(direction) {
    const token = identifier();
    const name = token.text;
    if (signals.has(name) || instances.has(name))
      fail('DUPLICATE_NAME', token, 'duplicate declaration ' + name);
    signals.set(name, { token, direction });
    if (direction !== 'wire') {
      ports.push({ name, direction, width: 1 });
      origins.set(name, span(token));
    }
    return token;
  }
  function reference() {
    const token = identifier();
    if (!signals.has(token.text)) fail('IMPLICIT_NET', token, 'undeclared net ' + token.text);
    return token;
  }
  function target() {
    const token = reference();
    const signal = signals.get(token.text);
    if (signal.direction === 'input')
      fail('INPUT_DRIVER', token, 'cannot drive input ' + token.text);
    if (signal.driven) fail('MULTIPLE_DRIVERS', token, 'multiple drivers for ' + token.text);
    return token;
  }

  // Keep the final operation pending so ~(x & y) and ~(x | y) are single gates.
  // A leading $ is unavailable to simple Verilog identifiers. Outputs must
  // never double as node IDs under the Logic IR shared namespace.
  function materialize(expr, wire) {
    if (expr.ref) return expr.ref;
    const id = wire ?? '$expr' + nodes.length;
    nodes.push({ id, op: expr.op, args: expr.args });
    origins.set(id, expr.location);
    return id;
  }
  function drive(token, expr, start, instance) {
    const name = token.text;
    const signal = signals.get(name);
    const id = materialize(expr, signal.direction === 'wire' ? name : undefined);
    signal.driven = true;
    const location = span(start, tokens[index - 1]);
    if (instance) location.instance = instance;
    if (expr.ref || name !== id) aliases.set(name, id);
    if (signal.direction === 'output') origins.get(name).assignment = location;
    else if (expr.ref) signal.alias = location;
    else origins.set(id, { ...location, declaration: span(signal.token) });
  }

  function expression(min = 0, depth = 0) {
    if (depth > 128) fail('DEPTH_LIMIT', peek(), 'expression nesting exceeds 128');
    const start = peek();
    let value;
    if (accept('(')) {
      value = expression(0, depth + 1);
      expect(')');
    } else if (accept('~')) {
      if (peek().text === '~') fail('SYNTAX', peek(), 'nested unary operators need parentheses');
      const input = expression(4, depth + 1);
      const location = span(start, tokens[index - 1]);
      if (input.op === 'and' || input.op === 'or')
        value = { op: 'n' + input.op, args: input.args, location };
      else value = { op: 'not', args: [materialize(input)], location };
    } else if (/^[0-9]/.test(start.text)) {
      if (!/^1'[bB][01]$/.test(start.text))
        fail('UNSUPPORTED_LITERAL', start, "expected 1'b0 or 1'b1");
      index++;
      value = { op: start.text.endsWith('0') ? 'zero' : 'one', args: [], location: span(start) };
    } else value = { ref: reference().text };

    while (binary.has(peek().text)) {
      const [op, precedence] = binary.get(peek().text);
      if (precedence < min) break;
      index++;
      const lhs = materialize(value);
      const rhs = materialize(expression(precedence + 1, depth + 1));
      value = { op, args: [lhs, rhs], location: span(start, tokens[index - 1]) };
    }
    if (min === 0 && accept('?')) {
      const select = materialize(value);
      const yes = materialize(expression(0, depth + 1));
      expect(':');
      const no = materialize(expression(0, depth + 1));
      const location = span(start, tokens[index - 1]);
      const inverse = materialize({ op: 'not', args: [select], location: { ...location } });
      const pos = materialize({ op: 'and', args: [select, yes], location: { ...location } });
      const neg = materialize({ op: 'and', args: [inverse, no], location: { ...location } });
      value = { op: 'or', args: [pos, neg], location };
    }
    return value;
  }

  expect('module');
  const module = identifier();
  expect('(');
  let direction;
  do {
    if (peek().text === 'input' || peek().text === 'output') {
      direction = tokens[index++].text;
      accept('wire');
    } else if (!direction) fail('PORT_DIRECTION', peek(), 'expected input or output');
    declare(direction);
  } while (accept(','));
  expect(')');
  expect(';');
  if (!ports.some((p) => p.direction === 'output'))
    fail('MISSING_OUTPUT', module, 'expected an output port');

  while (!accept('endmodule')) {
    const start = peek();
    if (accept('wire')) {
      let initialized;
      do {
        const token = declare('wire');
        const hasValue = accept('=');
        initialized ??= hasValue;
        if (initialized !== hasValue)
          fail('SYNTAX', token, 'wire declarations cannot mix assignments and bare names');
        if (hasValue) drive(token, expression(), token);
      } while (accept(','));
    } else if (accept('assign')) {
      const token = target();
      expect('=');
      drive(token, expression(), start);
    } else if (primitives.has(start.text)) {
      index++;
      let instance;
      if (peek().text !== '(') {
        const token = identifier();
        instance = token.text;
        if (signals.has(instance) || instances.has(instance))
          fail('DUPLICATE_NAME', token, 'duplicate instance ' + instance);
        instances.add(instance);
      }
      expect('(');
      const token = target();
      expect(',');
      const args = [materialize(expression())];
      if (start.text !== 'not') {
        expect(',');
        args.push(materialize(expression()));
      }
      expect(')');
      drive(
        token,
        { op: start.text, args, location: span(start, tokens[index - 1]) },
        start,
        instance,
      );
    } else fail('UNSUPPORTED_STATEMENT', start, 'expected wire, assign, gate or endmodule');
    expect(';');
  }
  if (peek().text) fail('TRAILING_SOURCE', peek(), 'expected a single module');

  // Collapse aliases iteratively, including dead ones. Validate every net
  // before constructing the final graph, not just the output cones.
  function resolve(name) {
    const path = new Set();
    while (aliases.has(name)) {
      if (path.has(name))
        fail('COMBINATIONAL_CYCLE', signals.get(name).token, 'alias cycle at ' + name);
      path.add(name);
      name = aliases.get(name);
    }
    for (const id of path) aliases.set(id, name);
    return name;
  }
  for (const [name, signal] of signals) {
    if (signal.direction !== 'input' && !signal.driven)
      fail('UNDRIVEN_NET', signal.token, 'undriven net ' + name);
  }
  for (const [name, signal] of signals) {
    if (signal.alias) {
      const origin = origins.get(resolve(name));
      (origin.aliases ??= []).push({ name, ...signal.alias });
    }
  }
  for (const node of nodes) node.args = node.args.map(resolve);
  for (const port of ports)
    if (port.direction === 'output') {
      port.source = resolve(port.name);
      origins.get(port.name).driver = port.source;
    }
  const logic = { ir_version: 'logic-ir/1.0', module: module.text, ports, nodes };
  try {
    logic.nodes = topologicalNodes(logic);
  } catch (e) {
    if (!(e instanceof LogicIRError)) throw e;
    const i = /^\$\.nodes\[(\d+)\]/.exec(e.path)?.[1];
    fail(e.code, origins.get(nodes[i]?.id) ?? module, e.message);
  }
  return { logic, origins: Object.fromEntries(origins) };
}
