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
    async operate(action, ir, options, signal) {
      const result = await call('operate', { action, ir, options }, signal);
      if (!result.ok)
        throw Object.assign(new Error(result.error.message), { code: result.error.code });
      return result.data;
    },
  };
}
