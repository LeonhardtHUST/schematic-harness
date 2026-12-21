import test from 'node:test';
import assert from 'node:assert/strict';
import * as oidc from 'openid-client';
import { createGateway } from './index.js';
import { readSpec } from '../core/data.js';
import { parseReaderResult } from '../reader/index.js';

const env = {
  SCHEMATIC_OIDC_CLIENT_ID: 'desktop',
  SCHEMATIC_OIDC_ISSUER: 'https://id.example',
  SCHEMATIC_MODEL_BASE_URL: 'https://model.example/v1',
  SCHEMATIC_VISION_MODELS: 'vision,missing',
};
const image =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const sample = readSpec('examples/ambiguous-crossing.ir.json');
const fake = {
  ...oidc,
  async discovery(url, id, metadata, auth) {
    return new oidc.Configuration(
      { issuer: url.origin, authorization_endpoint: url.origin + '/authorize' },
      id,
      metadata,
      auth,
    );
  },
  async authorizationCodeGrant(config, url, checks) {
    assert.equal(url.searchParams.get('state'), checks.expectedState);
    assert.ok(checks.expectedNonce && checks.pkceCodeVerifier && checks.idTokenExpected);
    return { claims: () => ({ sub: 'test' }), token_type: 'bearer', access_token: 'test-only' };
  },
};
async function auth(gateway, session, path, method = 'GET') {
  const res = {
    setHeader() {},
    writeHead(status, headers) {
      this.status = status;
      this.location = headers?.Location;
    },
    end(body) {
      this.body = body;
    },
  };
  await gateway.handle(
    { method, socket: { localPort: 47831 } },
    res,
    new URL('/api/auth/' + path, 'http://127.0.0.1:47831'),
    session,
  );
  return res;
}

test('gateway closed by default, strict model endpoint and bounded images', async () => {
  const gateway = createGateway({ env: {} });
  assert.equal((await auth(gateway, {}, 'login')).status, 503);
  assert.throws(() =>
    createGateway({ env: { ...env, SCHEMATIC_MODEL_BASE_URL: 'http://insecure.example' } }),
  );
  await assert.rejects(gateway.read({}, { image: 'file:///secret' }), { code: 'INVALID_IMAGE' });
  await assert.rejects(gateway.read({}, { image: 'data:image/png;base64,ZmFrZQ==' }), {
    code: 'INVALID_IMAGE',
  });
  await assert.rejects(gateway.read({}, { image }), { code: 'MODEL_GATEWAY_DISABLED' });
});

test('PKCE session binding, replay denial, model allowlist and logout', async () => {
  let sent = 0;
  const gateway = createGateway({
    env,
    client: fake,
    request: async (url, init) => {
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers.Authorization, 'Bearer test-only');
      if (url.endsWith('/models'))
        return Response.json({ data: [{ id: 'vision' }, { id: 'unlisted' }] });
      assert.equal(url, 'https://model.example/v1/chat/completions');
      const body = JSON.parse(init.body);
      assert.equal(body.model, 'vision');
      assert.equal(body.messages[1].content[0].image_url.url, image);
      sent++;
      return Response.json({
        model: 'vision',
        choices: [{ finish_reason: 'stop', message: { content: sample } }],
      });
    },
  });
  const session = {};
  const start = await auth(gateway, session, 'login');
  assert.equal(start.status, 303);
  const params = new URL(start.location).searchParams;
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.equal(params.get('redirect_uri'), 'http://127.0.0.1:47831/api/auth/callback');
  const callback = 'callback?code=test&state=' + params.get('state');
  assert.equal((await auth(gateway, {}, callback)).status, 401);
  assert.equal((await auth(gateway, session, 'callback?state=wrong')).status, 401);
  assert.equal((await auth(gateway, session, callback)).status, 303);
  assert.equal((await auth(gateway, session, callback)).status, 401);
  assert.deepEqual(await gateway.models(session), ['vision']);
  assert.deepEqual(session, {});
  await assert.rejects(gateway.read(session, { image, model: 'missing' }), {
    code: 'MODEL_NOT_AUTHORIZED',
  });
  await assert.rejects(gateway.read(session, { image, model: 'unlisted' }), {
    code: 'MODEL_NOT_AUTHORIZED',
  });
  assert.equal(sent, 0);
  const ir = await gateway.read(session, { image, model: 'vision' });
  assert.equal(sent, 1);
  assert.equal(ir.read_status, 'provisional');
  assert.equal(ir.observations.crossings[0].resolution, 'ambiguous');
  assert.ok(!ir.source.file && !ir.render_request);
  await auth(gateway, session, 'logout', 'POST');
  await assert.rejects(gateway.models(session), { code: 'LOGIN_REQUIRED' });
});

test('model cannot verify or forge review, omit uncertainties, guess crossings or inject duplicate JSON keys', () => {
  assert.equal(
    parseReaderResult(sample.replace('provisional', 'verified'), 'vision').read_status,
    'provisional',
  );
  for (const edit of [
    (ir) => (ir.revision_state = {}),
    (ir) => (ir.observations.crossings[0].user_confirmation = true),
    (ir) => (ir.interpretation.convention_verified = true),
    (ir) => (ir.uncertainties[0].resolution_status = 'resolved'),
    (ir) => (ir.uncertainties = []),
    (ir) => (ir.observations.crossings[0].resolution = 'disconnected'),
  ]) {
    const ir = JSON.parse(sample);
    edit(ir);
    assert.throws(() => parseReaderResult(JSON.stringify(ir), 'vision'), {
      code: 'READER_INVALID_IR',
    });
  }
  assert.throws(
    () => parseReaderResult(sample.replace('{', '{"read_status":"verified",'), 'vision'),
    { code: 'READER_INVALID_IR' },
  );
});
