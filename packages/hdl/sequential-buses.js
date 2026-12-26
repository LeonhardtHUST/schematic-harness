import { packedBits } from '../logic/packed-bits.js';
import { validateSequentialVector } from '../logic/sequential-vector.js';

// Expand only bitwise expressions of equal widths. A ternary can distribute
// over lanes if its selector is one scalar, never an entire packed vector.
export function sequentialBuses({ peek, take, accept, expect, id, fail, indexValue }) {
  const buses = new Map();
  let declared = 0,
    expanded = 0;

  function index() {
    const token = peek();
    if (
      /^[0-9]/.test(token.text) &&
      (!/^(0|[1-9][0-9]{0,4})$/.test(token.text) || Number(token.text) > 65535)
    )
      fail('expected a decimal index in 0..65535', token);
    return indexValue();
  }
  function range() {
    if (!accept('[')) return { left: null, right: null, width: 1 };
    const start = peek();
    const left = index();
    expect(':');
    const right = index();
    expect(']');
    const width = Math.abs(left - right) + 1;
    if (width > 256) fail('width exceeds 256 bits', start);
    return { left, right, width };
  }
  function declare(token, direction, shape) {
    const name = token.text;
    if (buses.has(name) || name.startsWith('__reg_')) fail('duplicate or reserved signal', token);
    declared += shape.width;
    if (declared > 4096) fail('declared bits exceed 4096', token);
    const bits = packedBits(name, shape.left, shape.right);
    buses.set(name, { name, direction, ...shape, bits });
    return bits.map((bit) => ({ ...token, text: bit.name }));
  }
  function reference(token, select = true) {
    const bus = buses.get(token.text);
    if (!bus) fail('unknown signal ' + token.text, token);
    let { bits } = bus;
    let { endOffset } = token;
    if (accept('[')) {
      if (!select) fail('expected whole assignment target', token);
      if (bus.left === null) fail('cannot select a scalar', token);
      const first = index();
      const last = accept(':') ? index() : first;
      endOffset = peek().endOffset;
      expect(']');
      const start = bits.findIndex((b) => b.index === first);
      const end = bits.findIndex((b) => b.index === last);
      if (start < 0 || end < 0) fail('selection outside declared range', token);
      if (start > end) fail('selection reverses declared direction', token);
      bits = bits.slice(start, end + 1);
    }
    return bits.map((bit) => ({ ...token, text: bit.name, endOffset }));
  }
  function rhs(width) {
    const lanes = Array.from({ length: width }, () => []);
    let ternary = false;
    expanded += 4 * width;
    while (peek().text !== ';') {
      const token = peek();
      if (!token.text) fail('unterminated assignment', token);
      expanded += width;
      if (expanded > 64000) fail('expanded token count exceeds 64000', token);
      let list;
      if (/^[a-zA-Z_]/.test(token.text)) {
        list = reference(id());
        if (peek().text === '?') {
          if (lanes[0].length || list.length !== 1)
            fail('expected leading one-bit selector', token);
          ternary = true;
          list = Array(width).fill(list[0]);
        }
      } else if (token.text === "'0" || token.text === "'1") {
        take();
        list = Array(width).fill({ ...token, text: "1'b" + token.text[1] });
      } else if (/^[0-9]/.test(token.text)) {
        const literal = /^([1-9][0-9]{0,2})'[bB]([01]+)$/.exec(take().text);
        if (!literal || Number(literal[1]) !== literal[2].length || literal[2].length !== width)
          fail('binary literal must match assignment width', token);
        list = [...literal[2]].map((b) => ({ ...token, text: "1'b" + b }));
      } else {
        if (
          !['~', '&', '^', '|', '(', ')', ':'].includes(token.text) &&
          !(token.text === '?' && ternary && lanes[0].length === 1)
        )
          fail('unsupported packed operator', token);
        list = Array(width).fill(take());
      }
      if (list.length !== width) fail('operand width differs from target', token);
      for (const [i, entry] of list.entries()) lanes[i].push(entry);
    }
    expect(';');
    if (!lanes[0].length) fail('empty assignment');
    return lanes;
  }
  function finish(core, next) {
    const ports = [],
      state = [];
    for (const bus of buses.values()) {
      if (bus.direction !== 'wire') ports.push(bus);
      if (next.has(bus.bits[0].name)) state.push({ ...bus, direction: 'state' });
    }
    return validateSequentialVector({ ir_version: 'sequential-vector/1.0', ports, state, core });
  }
  return {
    declare,
    range,
    reference,
    rhs,
    finish,
    scalar: (name) => buses.get(name)?.left === null,
  };
}
