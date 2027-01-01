import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { documents, problem } from './store.js';
import { createGateway } from '../../packages/model-gateway/index.js';
import { createOperations } from '../../packages/protocol/operations.js';
import { createExecutionRuntime } from '../../packages/protocol/execution.js';
import { protocol } from '../../packages/client/index.js';
import { parseUniqueJson } from '../../packages/core/json-text.js';
import { proveExport } from '../../packages/hdl/proof.js';
import { isDesignAsset, prepareDesign, proveDesign } from '../../packages/hdl/design.js';

const token = () => randomBytes(24).toString('base64url');
const files = new Map([
  ['/editor/fonts/index.js', '../../packages/editor/fonts/web.js'],
  ['/editor/fonts/han.woff2', '../../packages/editor/fonts/han.woff2'],
  ['/', '../web/index.html'],
  ['/style.css', '../web/style.css'],
  ...[
    'client/index',
    'workbench/index',
    'workbench/verilog',
    'workbench/verification',
    'workbench/design',
    'workbench/symbols',
    'hdl/index',
    'hdl/interface',
    'hdl/differences',
    'hdl/design-binding',
    'hdl/cone-binding',
    'hdl/proof-binding',
    'hdl/pin-table',
    'hdl/read-verilog',
    'hdl/parameters',
    'hdl/sequential',
    'hdl/sequential-buses',
    'hdl/sequential-hierarchy',
    'logic/sequential',
    'logic/sequential-vector',
    'logic/packed-bits',
    'hdl/verilog-keywords',
    'logic/index',
    'logic/data',
    'core/json-text',
    'core/logic-styles',
    'editor/model',
    'logic-devices/gates',
    'logic-devices/sn74hc',
    'editor/stages',
    'editor/router',
    'editor/labels',
    'editor/fonts/core',
    'editor/draw',
    'editor/branches',
    'editor/index',
  ].map((p) => ['/' + p + '.js', '../../packages/' + p + '.js']),
]);
async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) throw problem('TOO_LARGE', 413);
    chunks.push(chunk);
  }
  try {
    return parseUniqueJson(Buffer.concat(chunks).toString());
  } catch {
    throw problem('INVALID_JSON');
  }
}
export function createService({
  path = ':memory:',
  pairing = token(),
  gateway = createGateway(),
  execution = false,
  lean = process.env.SCHEMATIC_LEAN ?? 'lean',
} = {}) {
  const store = documents(path),
    sessions = new Map(),
    invites = new Map(),
    listeners = new Map();
  const readConfig = () => ({
    preset: 'default',
    backend: 'svg',
    diagramContext: 'engineering_schematic',
    allowBackendExecution: execution,
  });
  const runtime = { readConfig, ...createExecutionRuntime({ readConfig }) };
  const server = createServer(async (req, res) => {
    const send = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    try {
      const host = '127.0.0.1:' + req.socket.localPort,
        origin = 'http://' + host;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== origin))
        throw problem('INVALID_ORIGIN', 403);
      const url = new URL(req.url, origin),
        route = url.pathname;
      const post = req.method === 'POST';
      if (!post && req.method !== 'GET') throw problem('METHOD', 405);
      if (!post && files.has(route)) {
        if (route.endsWith('.woff2')) {
          res.setHeader('Content-Type', 'font/woff2');
          res.setHeader('Cache-Control', 'private, max-age=3600');
          return res.end(readFileSync(new URL(files.get(route), import.meta.url)));
        }
        const embedded = url.searchParams.get('embed') === 'siyuan';
        const frame = embedded ? 'http://127.0.0.1:* http://localhost:*' : '\u0027none\u0027';
        res.setHeader(
          'Content-Security-Policy',
          `default-src 'self';font-src 'self' data:;style-src 'self' 'unsafe-inline';img-src 'self' blob: data:;base-uri 'none';object-src 'none';frame-ancestors ${frame}`,
        );
        res.setHeader(
          'Content-Type',
          route === '/'
            ? 'text/html; charset=utf-8'
            : route.endsWith('.css')
              ? 'text/css'
              : 'text/javascript',
        );
        return res.end(readFileSync(new URL(files.get(route), import.meta.url)));
      }
      if (route === '/api/health') return send({ protocol, version: '0.2.0', execution });
      if (
        post &&
        (req.headers['x-schematic'] !== protocol ||
          req.headers['content-type'] !== 'application/json')
      )
        throw problem('INVALID_REQUEST', 403);
      const now = Date.now();
      for (const [key, s] of sessions)
        if (s.expires <= now) {
          sessions.delete(key);
          for (const [stream, owner] of listeners) if (owner === s) stream.end();
        }
      for (const [key, item] of invites) if (item.expires <= now) invites.delete(key);
      if (post && route === '/api/pair') {
        const { code, workspace } = await body(req);
        const invite = invites.get(code);
        const embedded = workspace === 'siyuan';
        if (invite ? embedded : workspace === 'dsh' || code !== pairing)
          throw problem('PAIRING_DENIED', 403);
        if (invite) invites.delete(code);
        const key = token();
        sessions.set(key, {
          workspace: embedded ? 'siyuan' : 'local',
          document: invite?.id,
          embedded,
          expires: now + 8 * 3600000,
          operations: createOperations(runtime),
        });
        if (!invite && !embedded)
          res.setHeader('Set-Cookie', 'sh_session=' + key + '; HttpOnly; SameSite=Lax; Path=/');
        return send({ session: key, document: invite?.id });
      }
      const key =
        req.headers['x-session'] ?? req.headers.cookie?.match(/(?:^|; *)sh_session=([\w-]+)/)?.[1];
      const session = sessions.get(key);
      if (!session) throw problem('PAIR_REQUIRED', 401);
      const { workspace, document } = session;
      if (document && (!req.headers['x-session'] || !route.startsWith('/api/documents')))
        throw problem('DOCUMENT_ONLY', 403);
      if (
        session.embedded &&
        (!req.headers['x-session'] ||
          !['/api/operate', '/api/session', '/api/proof', '/api/design'].includes(route))
      )
        throw problem('EMBED_ONLY', 403);
      if (route === '/api/session')
        return send({ workspace, execution: execution && !session.embedded });
      if (route.startsWith('/api/auth/')) return await gateway.handle(req, res, url, session);
      if (route === '/api/models' && !post) return send(await gateway.models(session));
      if (route === '/api/reader' && post) {
        const abort = new AbortController();
        res.on('close', () => abort.abort());
        return send(await gateway.read(session, await body(req), abort.signal));
      }
      if (route === '/api/operate' && post) {
        const input = await body(req);
        if (
          session.embedded &&
          ['confirm_execution', 'render_execute', 'simulate_execute'].includes(input.action)
        )
          throw problem('EXECUTION_DISABLED', 403);
        return send(await session.operations.operate(input, { agent: { id: workspace } }));
      }
      if (route === '/api/invite' && post) {
        const { id } = await body(req);
        store.get(workspace, id);
        const code = token();
        invites.set(code, { id, expires: now + 120000 });
        return send({ code });
      }
      if (route === '/api/events' && !post) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(': ready\n\n');
        listeners.set(res, session);
        res.on('close', () => {
          listeners.delete(res);
        });
        return;
      }
      if (route === '/api/documents') {
        if (!post)
          return send(store.list(workspace).filter((row) => !document || row.id === document));
        const input = await body(req);
        if (document && input.id !== document) throw problem('DOCUMENT_ONLY', 403);
        const saved = store.save(workspace, input);
        for (const [stream, s] of listeners)
          if (s.workspace === workspace)
            stream.write(
              'data: ' + JSON.stringify({ id: saved.id, revision: saved.revision }) + '\n\n',
            );
        return send(saved);
      }
      const design = route.match(/^\/api\/documents\/([a-f0-9-]{36})\/design$/);
      if (
        post &&
        ((!document && route === '/api/design') ||
          (design && (!document || design[1] === document)))
      ) {
        const input = await body(req);
        const allowed = design ? ['spec', 'revision'] : ['spec', 'map', 'ir', 'asset'];
        if (
          !input?.spec ||
          Object.keys(input).some((key) => !allowed.includes(key)) ||
          (design && !Number.isSafeInteger(input.revision)) ||
          ('asset' in input && (!session.embedded || !input.ir || !isDesignAsset(input.asset))) ||
          (!design && (typeof input.map !== 'boolean' || (input.map && 'ir' in input)))
        )
          throw problem('INVALID_REQUEST');
        const saved = design && store.get(workspace, design[1]);
        if (saved && saved.revision !== input.revision) throw problem('REVISION_CONFLICT', 409);
        const bound = saved
          ? { id: saved.id, revision: saved.revision }
          : input.asset
            ? { asset: input.asset }
            : null;
        const abort = new AbortController();
        res.on('close', () => abort.abort());
        let data;
        try {
          data = input.map
            ? prepareDesign(input.spec).preview
            : await proveDesign(
                input.spec,
                saved ? saved.project.ir : input.ir,
                bound,
                lean,
                abort.signal,
              );
        } catch (error) {
          return send({
            ok: false,
            error: { code: 'INVALID_DESIGN', message: error.message.slice(0, 500) },
          });
        }
        if (res.destroyed) return;
        if (saved && saved.revision !== store.get(workspace, saved.id).revision)
          throw problem('REVISION_CONFLICT', 409);
        return send({ ok: true, data });
      }
      // A single-document session can only verify the latest stored diagram.
      // The expected revision must match the server's before and after Lean.
      const check = route.match(/^\/api\/documents\/([a-f0-9-]{36})\/verification$/);
      const draft = !document && route === '/api/proof';
      if (post && (draft || (check && (!document || check[1] === document)))) {
        const input = await body(req);
        const allowed = [
          'contract',
          'style',
          'reference',
          ...(draft ? ['ir'] : ['revision', 'prove']),
        ];
        if (
          !input ||
          typeof input !== 'object' ||
          Array.isArray(input) ||
          Object.keys(input).some((k) => !allowed.includes(k)) ||
          (!draft && !Number.isSafeInteger(input.revision)) ||
          (input.prove !== undefined && typeof input.prove !== 'boolean')
        )
          throw problem('INVALID_REQUEST');
        const saved = draft ? null : store.get(workspace, check[1]);
        if (saved && saved.revision !== input.revision) throw problem('REVISION_CONFLICT', 409);
        const { contract, style, reference } = input;
        const result = await session.operations.operate(
          {
            action: 'verilog',
            ir: saved ? saved.project.ir : input.ir,
            options: { contract, style, verify: { reference } },
          },
          { agent: { id: workspace } },
        );
        if (result.ok && (draft || input.prove)) {
          const abort = new AbortController();
          res.on('close', () => abort.abort());
          if (res.destroyed) return;
          result.data.verification.generated = await proveExport(
            result.data,
            reference,
            lean,
            abort.signal,
            saved ? saved.project.ir : input.ir,
            contract,
          );
          if (res.destroyed) return;
        }
        if (result.ok && saved) {
          const { id, revision } = saved;
          if (revision !== store.get(workspace, id).revision)
            throw problem('REVISION_CONFLICT', 409);
          result.data.verification.binding.document = { id, revision };
        }
        return send(result);
      }
      const match = route.match(/^\/api\/documents\/([a-f0-9-]{36})$/);
      if (match && !post && (!document || match[1] === document))
        return send(
          store.get(
            workspace,
            match[1],
            url.searchParams.has('revision') ? Number(url.searchParams.get('revision')) : null,
          ),
        );
      throw problem('NOT_FOUND', 404);
    } catch (e) {
      if (!res.headersSent) send({ error: e.status ? e.code : 'REQUEST_FAILED' }, e.status || 500);
      else res.end();
    }
  });
  server.on('close', () => store.close());
  return { server, pairing };
}
if (import.meta.main) {
  const dir = join(homedir(), '.schematic-harness');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { server, pairing } = createService({
    path: join(dir, 'projects.sqlite'),
    execution: process.env.SCHEMATIC_ALLOW_EXECUTION === '1',
  });
  server.listen(47831, '127.0.0.1', () =>
    console.log('http://127.0.0.1:47831/\nLocal pairing code:', pairing),
  );
}
