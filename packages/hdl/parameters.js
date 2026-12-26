import { VerilogError } from './read-verilog.js';

const decimal = /^(0|[1-9][0-9]{0,4})$/;
function fail(code, token, message) {
  throw new VerilogError(code, token, message);
}

export function bounded(value, token) {
  if (!Number.isInteger(value) || value < 0 || value > 65535)
    fail('PARAMETER_RANGE', token, 'expected an integer in 0..65535');
  return value;
}

export function readConstant(peek, take, has) {
  const terms = [];
  const first = peek();
  do {
    const subtract = terms.length > 0 && take().text === '-';
    const term = peek();
    if (decimal.test(term.text)) bounded(Number(term.text), term);
    else if (!has(term.text))
      fail('INVALID_PARAMETER', term, 'expected a decimal, declared parameter or active genvar');
    terms.push({ subtract, token: take() });
    if (terms.length > 16) fail('HIERARCHY_LIMIT', term, 'too many terms in size expression');
  } while (peek().text === '+' || peek().text === '-');
  return { ...first, terms, endOffset: terms.at(-1).token.endOffset };
}

export function readParameters(accept, expect, peek, declare, constant, parameters) {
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
}

export function evaluate(expr, env) {
  let value = 0;
  for (const { subtract, token } of expr.terms) {
    const n = env.get(token.text) ?? Number(token.text);
    value = bounded(subtract ? value - n : value + n, token);
  }
  return value;
}

export function parseParameters(values) {
  const parameters = Object.create(null);
  for (const pair of values ?? []) {
    const match = /^([a-zA-Z_][a-zA-Z_0-9$]*)=(0|[1-9][0-9]{0,4})$/.exec(pair);
    if (!match || Object.hasOwn(parameters, match[1]))
      throw Error('Invalid or repeated --param ' + pair);
    parameters[match[1]] = Number(match[2]);
  }
  return parameters;
}
