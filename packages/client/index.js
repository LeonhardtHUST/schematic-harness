export const protocol = 'schematic-harness/1';
export const endpoint = 'http://127.0.0.1:47831';
export function createClient(base = endpoint, request = fetch) {
  let ticket = '';
  async function call(path, body, signal) {
    const response = await request(base + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        'X-Schematic': protocol,
        ...(ticket ? { 'X-Session': ticket } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal,
      redirect: 'error',
    });
    const data = await response.json();
    if (!response.ok)
      throw Object.assign(
        new Error(data.error?.message ?? data.error?.code ?? data.error ?? 'SERVICE_ERROR'),
        { code: data.error?.code ?? data.error, status: response.status },
      );
    return data;
  }
  async function operation(path, data, signal) {
    const result = await call(path, data, signal);
    if (!result.ok)
      throw Object.assign(new Error(result.error.message), { code: result.error.code });
    return result.data;
  }
  return {
    call,
    async pair(code, workspace = 'local') {
      const health = await call('health');
      if (health.protocol !== protocol) throw Error('INCOMPATIBLE_SERVICE');
      const result = await call('pair', { code, workspace });
      ticket = result.session;
    },
    list: () => call('documents'),
    get: (id) => call('documents/' + encodeURIComponent(id)),
    save: (data) => call('documents', data),
    operate: (action, ir, options, signal) => operation('operate', { action, ir, options }, signal),
    prove: (ir, options, signal) => operation('proof', { ir, ...options }, signal),
    mapDesign: (spec, signal) => operation('design', { spec, map: true }, signal),
    verifyDesign: (spec, ir, document, signal) =>
      document && !document.asset
        ? operation(
            'documents/' + encodeURIComponent(document.id) + '/design',
            { spec, revision: document.revision },
            signal,
          )
        : operation('design', { spec, ir, map: false, asset: document?.asset }, signal),
    verifyDocument: (id, data, signal) =>
      operation('documents/' + encodeURIComponent(id) + '/verification', data, signal),
  };
}
