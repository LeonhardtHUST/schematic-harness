import * as oidc from 'openid-client';
import { parseUniqueJson } from '../core/json-text.js';
import { readerPrompt, parseReaderResult } from '../reader/index.js';

function problem(code, status) {
  return Object.assign(new Error(code), { code, status });
}

function imageData(value) {
  if (typeof value !== 'string' || value.length > 7 * 1024 * 1024)
    throw problem('IMAGE_TOO_LARGE_OR_MISSING', 400);
  const header = /^data:image\/(png|jpeg|webp);base64,/.exec(value);
  if (!header) throw problem('INVALID_IMAGE', 400);
  const data = value.slice(header[0].length);
  const buffer = Buffer.from(data, 'base64');
  const valid = {
    png: buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    jpeg: buffer.subarray(0, 3).toString('hex') === 'ffd8ff',
    webp:
      buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP',
  };
  if (!valid[header[1]] || buffer.toString('base64') !== data || buffer.length > 5 * 1024 * 1024)
    throw problem('INVALID_IMAGE', 400);
  return value;
}

async function boundedJson(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Error();
    chunks.push(chunk);
  }
  return parseUniqueJson(Buffer.concat(chunks).toString('utf8'));
}

function httpsEndpoint(raw) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new Error('Expected HTTPS endpoint without credentials, query or fragment');
  return url;
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

// Grants are scoped to server-created session objects; they cannot be serialized to clients.
export function createGateway({ env = process.env, request = fetch, client = oidc } = {}) {
  const issuer = env.SCHEMATIC_OIDC_ISSUER;
  const clientId = env.SCHEMATIC_OIDC_CLIENT_ID;
  const base = env.SCHEMATIC_MODEL_BASE_URL?.replace(/\/+$/, '');
  const allowed = new Set(
    (env.SCHEMATIC_VISION_MODELS ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  );
  const configured = Boolean(issuer && clientId && base && allowed.size);
  if (configured) {
    httpsEndpoint(issuer);
    httpsEndpoint(base);
  }
  const grants = new WeakMap();
  const attempts = new WeakMap();
  function current(session) {
    const grant = grants.get(session);
    if (grant && grant.expires > Date.now()) return grant;
    grants.delete(session);
  }
  async function handle(req, res, url, session) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
      grants.delete(session);
      attempts.delete(session);
      return json(res, 200, { authenticated: false });
    }
    if (req.method !== 'GET') return json(res, 405, { error: 'METHOD_NOT_ALLOWED' });
    if (url.pathname === '/api/auth/status')
      return json(res, 200, { configured, authenticated: !!current(session) });
    if (!configured) return json(res, 503, { error: 'MODEL_GATEWAY_DISABLED' });
    try {
      // The redirect must refer to this server, independent of untrusted Host headers.
      const port = req.socket.localPort;
      const redirect = 'http://127.0.0.1:' + port + '/api/auth/callback';
      if (url.pathname === '/api/auth/login') {
        const config = await client.discovery(new URL(issuer), clientId, undefined, client.None());
        const pkceCodeVerifier = client.randomPKCECodeVerifier();
        const expectedState = client.randomState();
        const expectedNonce = client.randomNonce();
        const location = client.buildAuthorizationUrl(config, {
          response_type: 'code',
          redirect_uri: redirect,
          scope: ['openid', env.SCHEMATIC_OIDC_SCOPE?.trim()].filter(Boolean).join(' '),
          state: expectedState,
          nonce: expectedNonce,
          code_challenge: await client.calculatePKCECodeChallenge(pkceCodeVerifier),
          code_challenge_method: 'S256',
        });
        httpsEndpoint(location.origin);
        attempts.set(session, {
          config,
          redirect,
          expires: Date.now() + 300000,
          checks: { expectedState, expectedNonce, pkceCodeVerifier, idTokenExpected: true },
        });
        res.writeHead(303, { Location: location.href });
        return res.end();
      }
      if (url.pathname !== '/api/auth/callback') return json(res, 404, { error: 'NOT_FOUND' });
      const attempt = attempts.get(session);
      if (
        !attempt ||
        attempt.expires <= Date.now() ||
        attempt.redirect !== redirect ||
        url.searchParams.get('state') !== attempt.checks.expectedState ||
        attempt.pending
      )
        throw new Error();
      attempt.pending = true;
      const tokens = await client.authorizationCodeGrant(
        attempt.config,
        new URL(redirect + url.search),
        attempt.checks,
      );
      if (
        attempts.get(session) !== attempt ||
        !tokens.claims()?.sub ||
        tokens.token_type !== 'bearer' ||
        !tokens.access_token
      )
        throw new Error();
      attempts.delete(session);
      grants.set(session, {
        token: tokens.access_token,
        expires: Date.now() + Math.min(tokens.expires_in ?? 300, 3600) * 1000,
      });
      res.writeHead(303, { Location: '/' });
      return res.end();
    } catch {
      return json(res, 401, { error: 'OIDC_LOGIN_FAILED' });
    }
  }

  async function call(session, path, body, signal) {
    if (!configured) throw problem('MODEL_GATEWAY_DISABLED', 503);
    const grant = current(session);
    if (!grant) throw problem('LOGIN_REQUIRED', 401);
    const timeout = AbortSignal.timeout(body ? 90000 : 10000);
    try {
      const response = await request(base + path, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + grant.token, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) throw new Error();
      const result = await boundedJson(response);
      if (current(session) !== grant) throw new Error();
      return result;
    } catch {
      throw problem(
        signal?.aborted
          ? 'MODEL_CANCELLED'
          : timeout.aborted
            ? 'MODEL_TIMEOUT'
            : 'MODEL_REQUEST_FAILED',
        502,
      );
    }
  }

  async function models(session, signal) {
    const catalog = await call(session, '/models', undefined, signal);
    if (!Array.isArray(catalog?.data)) throw problem('INVALID_CATALOG', 502);
    return [...new Set(catalog.data.map((row) => row?.id).filter((id) => allowed.has(id)))];
  }

  async function read(session, { model, image }, signal) {
    const data = imageData(image);
    const grant = current(session);
    if (!(await models(session, signal)).includes(model) || current(session) !== grant)
      throw problem('MODEL_NOT_AUTHORIZED', 403);
    const result = await call(
      session,
      '/chat/completions',
      {
        model,
        stream: false,
        messages: [
          { role: 'system', content: readerPrompt() },
          { role: 'user', content: [{ type: 'image_url', image_url: { url: data } }] },
        ],
      },
      signal,
    );
    const choice = result?.choices?.[0];
    if (
      choice?.finish_reason !== 'stop' ||
      choice.message?.tool_calls ||
      (result.model && result.model !== model)
    )
      throw problem('READER_INCOMPLETE_OR_WRONG_MODEL', 422);
    return parseReaderResult(choice.message?.content, model);
  }
  return { handle, models, read };
}
