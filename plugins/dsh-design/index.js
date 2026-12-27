// Private integration fixture. The runner copies the shared client into
// the disposable plugin package and supplies one invitation per document.
import { request } from 'node:http';
import { createClient } from './api.js';

// A cold Lean build can exceed fetch's five-minute header timeout.
// Keep the shared client's authentication and revision checks intact.
function localRequest(url, { method, headers, signal, body }) {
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
export const name = 'schematic-harness-dsh-verification';
export const inject = ['commands'];
export function apply(ctx) {
  const port = Number(process.env.SCHEMATIC_FIXTURE_PORT);
  const code = process.env.SCHEMATIC_FIXTURE_INVITE;
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !code) return;
  const clients = [];
  let owner, job;
  let serial = 0;
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort(), 'release pending verification');
  async function verify({ client, doc }, spec) {
    try {
      return await client.verifyDesign(spec, undefined, doc, lifetime.signal);
    } catch (e) {
      return { error: e.status === 409 ? 'REVISION_CONFLICT' : 'CHECK_FAILED' };
    }
  }
  ctx.effect(
    () =>
      ctx.commands.register({
        name: 'hdlcheck',
        description: 'Verify the isolated tower document.',
        recordInput: false,
        input: { hint: '{"action":"connect"}' },
        async handler({ agent, rawInput }) {
          const reply = (data) => ({ kind: 'success', text: JSON.stringify(data) });
          try {
            const req = JSON.parse(rawInput);
            if (req.action === 'connect' && !clients.length) {
              for (const invite of JSON.parse(code)) {
                const client = createClient('http://127.0.0.1:' + port, localRequest);
                await client.pair(invite, 'dsh');
                const rows = await client.list();
                if (rows.length !== 1) throw Error();
                const { id, revision, title } = rows[0];
                clients.push({ client, doc: { id, revision }, title });
              }
              owner = agent.id;
              return reply({
                projects: clients.map(({ title, doc }) => ({ title, revision: doc.revision })),
              });
            }
            if (!clients.length || owner !== agent.id) throw Error();
            if (req.action === 'status' && job && req.ticket === job.ticket) {
              const data = job.result;
              if (!data) return reply({ ticket: job.ticket });
              job = undefined;
              return reply(data);
            }
            if (
              req.action !== 'verify' ||
              job ||
              !Number.isInteger(req.index) ||
              !clients[req.index]
            )
              throw Error();
            const spec = {
              kind: 'composition',
              top: 'tower',
              source: req.source,
              params: [req.param],
              mode: 'packages',
            };
            // A DSH command can end before a cold kernel build. One pending
            // job belongs to this session. Its result can be read only once.
            const next = { ticket: ++serial };
            job = next;
            void verify(clients[req.index], spec).then((result) => {
              next.result = result;
            });
            return reply({ ticket: next.ticket });
          } catch (e) {
            return reply({ error: e.status === 409 ? 'REVISION_CONFLICT' : 'CHECK_FAILED' });
          }
        },
      }),
    'isolated tower verification',
  );
}
