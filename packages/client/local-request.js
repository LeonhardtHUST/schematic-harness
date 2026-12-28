import { request } from 'node:http';

// A cold Lean build can exceed fetch's five-minute header timeout.
// Keep the shared client's authentication and revision checks intact.
export function localRequest(url, { method, headers, signal, body }) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers, signal }, (res) => {
      let payload = '';
      res.setEncoding('utf8');
      res.on('error', reject);
      res.on('data', (chunk) => {
        payload += chunk;
        if (payload.length > 8 * 1024 * 1024) res.destroy(Error('Oversized response'));
      });
      res.on('end', () =>
        resolve({
          ok: res.statusCode === 200,
          status: res.statusCode,
          json: () => JSON.parse(payload),
        }),
      );
    });
    req.setTimeout(890000, () => req.destroy(Error('Local verification timeout')));
    req.on('error', reject);
    req.end(body);
  });
}
