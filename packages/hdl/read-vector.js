import { readScalarTokens, tokenizeVerilog, VerilogError } from './read-verilog.js';
import { isKeyword } from './verilog-keywords.js';
import { packedBits } from '../logic/packed-bits.js';

const MAX_WIDTH = 256;
const MAX_BITS = 4096;
const MAX_TOKENS = 64_000;
const operators = new Set(['~', '&', '^', '|', '(', ')']);
const primitives = new Set(['not', 'and', 'or', 'xor', 'nand', 'nor']);
const reservedPorts = new Set(['GND', 'VCC', 'constructor', 'prototype', '__proto__']);

function fail(code, token, message) {
  throw new VerilogError(code, token, message);
}

// Translate only equal-width bitwise expressions. Every operand, including a
// range with increasing indices, is ordered from left (MSB) to right (LSB).
// Pass tokens to the scalar checker directly to keep original source spans.
export function readVector(source, { witness = false } = {}) {
  return readVectorTokens(tokenizeVerilog(source, { ranges: true }), { witness });
}

// A hierarchy elaboration also supplies this token stream, with all parameters
// resolved and only one module left. Keep one implementation of bit ordering.
export function readVectorTokens(tokens, { witness = false } = {}) {
  let cursor = 0;
  const peek = () => tokens[cursor];
  const take = () => tokens[cursor++];
  function accept(text) {
    if (peek().text === text) return take();
  }
  function expect(text) {
    return accept(text) ?? fail('SYNTAX', peek(), 'expected ' + text);
  }
  function identifier() {
    const token = peek();
    if (!/^[a-zA-Z_][a-zA-Z_0-9$]*$/.test(token.text) || isKeyword(token.text))
      fail('IDENTIFIER', token, 'expected a simple non-keyword identifier');
    if (token.text.length > 128) fail('VECTOR_LIMIT', token, 'identifier exceeds 128 characters');
    return take();
  }
  function index() {
    const token = peek();
    if (!/^(0|[1-9][0-9]{0,4})$/.test(token.text) || Number(token.text) > 65535)
      fail('INVALID_INDEX', token, 'expected a decimal index in 0..65535');
    return Number(take().text);
  }
  function range() {
    if (!accept('[')) return { left: null, right: null, width: 1 };
    const start = peek();
    const left = index();
    expect(':');
    const right = index();
    expect(']');
    const width = Math.abs(left - right) + 1;
    if (width > MAX_WIDTH) fail('VECTOR_LIMIT', start, 'width exceeds ' + MAX_WIDTH);
    return { left, right, width };
  }

  const flat = [];
  const signals = new Map();
  const instances = new Set();
  const names = new Set();
  function budget(count, token) {
    if (flat.length + count > MAX_TOKENS)
      fail('VECTOR_LIMIT', token, 'expanded token count exceeds ' + MAX_TOKENS);
  }
  function declare(direction, shape) {
    const token = identifier();
    const { text: id } = token;
    if (signals.has(id) || instances.has(id))
      fail('DUPLICATE_NAME', token, 'duplicate declaration ' + id);
    const { left, right, width } = shape;
    if (names.size + width > MAX_BITS)
      fail('VECTOR_LIMIT', token, 'declared bits exceed ' + MAX_BITS);
    const bits = packedBits(id, left, right);
    for (const [i, { name }] of bits.entries()) {
      if (names.has(name)) fail('FLAT_NAME_COLLISION', token, 'duplicate scalar name ' + name);
      if (direction !== 'wire' && (name.includes('$') || reservedPorts.has(name)))
        fail('RESERVED_PORT', token, 'reserved port name ' + name);
      names.add(name);
      if (i) flat.push({ ...token, text: ',' });
      flat.push({ ...token, text: name });
    }
    signals.set(id, { direction, ...shape, bits });
  }

  // Reject selections before flattening. Reordering a reversed part-select
  // would silently turn invalid Verilog into a different, valid circuit.
  function reference(pin = false) {
    const token = identifier();
    const signal = signals.get(token.text);
    if (!signal) fail('IMPLICIT_NET', token, 'undeclared net ' + token.text);
    let { bits } = signal;
    if (accept('[')) {
      if (signal.left === null) fail('SCALAR_SELECT', token, 'cannot select a scalar');
      const start = peek();
      const left = index();
      if (pin && peek().text === ':') fail('VECTOR_PIN', start, 'gate pins require a bit-select');
      const right = accept(':') ? index() : left;
      expect(']');
      const first = bits.findIndex((bit) => bit.index === left);
      const last = bits.findIndex((bit) => bit.index === right);
      if (first < 0 || last < 0) fail('INDEX_RANGE', start, 'selection outside declared bounds');
      if (first > last) fail('REVERSED_SELECT', start, 'selection reverses declared direction');
      bits = bits.slice(first, last + 1);
    } else if (pin && signal.left !== null)
      fail('VECTOR_PIN', token, 'gate pins require a scalar or a bit-select');
    const { endOffset } = tokens[cursor - 1];
    return bits.map(({ name }) => ({ ...token, text: name, endOffset }));
  }

  function operand(width) {
    const token = peek();
    if (operators.has(token.text)) return Array(width).fill(take());
    if (/^[0-9]/.test(token.text)) {
      const match = /^([1-9][0-9]{0,2})'[bB]([01]+)$/.exec(token.text);
      if (!match || Number(match[1]) !== match[2].length)
        fail('UNSUPPORTED_LITERAL', token, 'binary literal requires exactly its declared bits');
      if (match[2].length !== width)
        fail('WIDTH_MISMATCH', token, 'literal width differs from target');
      take();
      return [...match[2]].map((digit) => ({ ...token, text: "1'b" + digit }));
    }
    const bits = reference();
    if (bits.length !== width) fail('WIDTH_MISMATCH', token, 'operand width differs from target');
    return bits;
  }

  function assignment(start) {
    const targets = reference();
    const equal = expect('=');
    const lanes = targets.map((bit) => [start, bit, equal]);
    const width = targets.length;
    let count = 4 * width; // assign, target, equals, semicolon
    budget(count, start);
    while (peek().text !== ';') {
      count += width;
      budget(count, peek());
      const list = operand(width);
      for (let i = 0; i < width; i++) lanes[i].push(list[i]);
    }
    const end = expect(';');
    for (const lane of lanes) {
      for (const token of lane) flat.push(token);
      flat.push(end);
    }
  }

  // Explicit scalar pins only. A primitive attached to a whole vector can
  // have width rules different from a per-bit replication of the primitive.
  function gate() {
    const op = take();
    flat.push(op);
    if (peek().text !== '(') {
      const instance = identifier();
      if (signals.has(instance.text) || instances.has(instance.text))
        fail('DUPLICATE_NAME', instance, 'duplicate instance ' + instance.text);
      instances.add(instance.text);
      flat.push(instance);
    }
    flat.push(expect('('), reference(true)[0], expect(','), reference(true)[0]);
    if (op.text !== 'not') flat.push(expect(','), reference(true)[0]);
    flat.push(expect(')'), expect(';'));
    budget(0, op);
  }

  flat.push(expect('module'), identifier(), expect('('));
  let direction, shape;
  while (true) {
    if (peek().text === 'input' || peek().text === 'output') {
      direction = peek().text;
      flat.push(take());
      accept('wire');
      shape = range();
    } else if (!direction) fail('PORT_DIRECTION', peek(), 'expected input or output');
    declare(direction, shape);
    if (peek().text !== ',') break;
    flat.push(take());
  }
  flat.push(expect(')'), expect(';'));
  while (peek().text !== 'endmodule') {
    if (peek().text === 'wire') {
      flat.push(take());
      const shape = range();
      declare('wire', shape);
      while (peek().text === ',') {
        flat.push(take());
        declare('wire', shape);
      }
      flat.push(expect(';'));
    } else if (peek().text === 'assign') assignment(take());
    else if (primitives.has(peek().text)) gate();
    else fail('UNSUPPORTED_STATEMENT', peek(), 'expected wire, assign, scalar gate or endmodule');
  }
  flat.push(expect('endmodule'));
  if (peek().text) fail('TRAILING_SOURCE', peek(), 'expected a single module');
  budget(1, peek());
  flat.push(peek());
  const { logic, origins } = readScalarTokens(flat);
  const result = { logic, origins, buses: Object.fromEntries(signals) };
  if (witness) result.scalar = flat.slice(0, -1).map((t) => t.text);
  return result;
}
