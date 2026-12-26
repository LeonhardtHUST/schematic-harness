export class LogicIRError extends Error {
  constructor(code, path, message) {
    super(`${path}: ${message}`);
    this.name = 'LogicIRError';
    this.code = code;
    this.path = path;
  }
}

export function fail(code, path, message) {
  throw new LogicIRError(code, path, message);
}

export function dataKeys(value, path, array = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value) !== array)
    fail('INVALID_SHAPE', path, array ? 'expected array' : 'expected object');
  const proto = Object.getPrototypeOf(value);
  if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null)
    fail('INVALID_SHAPE', path, 'expected plain JSON data');

  const keys = Reflect.ownKeys(value);
  for (const [index, key] of keys.entries()) {
    if (array && key === 'length' && index === value.length) continue;
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !field.enumerable || !Object.hasOwn(field, 'value'))
      fail('INVALID_SHAPE', path, 'expected own enumerable data properties');
    if (array && key !== String(index))
      fail('INVALID_SHAPE', path, 'expected dense array without extra fields');
  }
  return keys;
}

export function record(value, path, fields, optional = []) {
  const keys = dataKeys(value, path);
  for (const key of fields)
    if (!Object.hasOwn(value, key)) fail('INVALID_SHAPE', `${path}.${key}`, 'missing field');
  for (const key of keys)
    if (!fields.includes(key) && !optional.includes(key))
      fail('INVALID_SHAPE', `${path}.${key}`, 'unexpected field');
}
