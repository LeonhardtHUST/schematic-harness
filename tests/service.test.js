import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createService } from '../apps/server/index.js';
import { createClient } from '../packages/client/index.js';
test('local API isolates paired documents, versions, reviews and runner', async (t) => {
  const { server, pairing } = createService();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const a = createClient(base),
    b = createClient(base);
  await assert.rejects(a.list(), /PAIR_REQUIRED/);
  await assert.rejects(a.pair('invalid'), /PAIRING_DENIED/);
  assert.equal(
    (
      await fetch(base + '/api/pair', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
      })
    ).status,
    403,
  );
  await a.pair(pairing);
  const { examples } = await a.operate('examples');
  const ir = examples[0].ir;
  assert.equal((await a.operate('validate', ir)).valid, true);
  assert.match((await a.operate('render', ir, { backend: 'svg' })).svg, /<svg/);
  for (const backend of ['schemdraw', 'circuitikz'])
    assert.ok((await a.operate('render', ir, { backend })).source);
  await assert.rejects(a.operate('render', ir, { preset: 'gbt-strict' }), {
    code: 'SYMBOL_UNVERIFIED',
  });
  await assert.rejects(a.operate('confirm_execution', ir, { backend: 'schemdraw' }), {
    code: 'SANDBOX_DENIED',
  });
  const doc = await a.save({ title: 'rc', project: { ir, layout: {} } });
  await assert.rejects(a.save({ id: '', revision: 0, title: 'bad', project: { ir } }));
  const other = await a.save({ title: 'second', project: { ir, layout: {} } });
  const { code } = await a.call('invite', { id: doc.id });
  await assert.rejects(b.pair(pairing, 'dsh'));
  await b.pair(code, 'dsh');
  await assert.rejects(createClient(base).pair(code));
  assert.equal((await b.list()).length, 1);
  await assert.rejects(b.get(other.id));
  await assert.rejects(b.save(other));
  await assert.rejects(b.operate('examples'));
  const next = await b.save({ ...doc, title: 'updated' });
  assert.equal(next.revision, 2);
  await assert.rejects(a.save(doc), /REVISION_CONFLICT/);
  assert.equal((await a.get(doc.id)).title, 'updated');
  assert.equal((await a.call('documents/' + doc.id + '?revision=1')).title, 'rc');
  const ambiguous = examples[1].ir;
  const state = (await a.operate('validate', ambiguous)).revision_state;
  const confirmation = {
    expectedHash: state.hash,
    expectedRevision: state.revision,
    crossingId: ambiguous.observations.crossings[0].id,
    resolution: 'disconnected',
    note: 'tested',
    evidence: { kind: 'user-confirmation', note: 'tested' },
  };
  const confirmed = await a.operate('confirm_crossing', ambiguous, {
    crossingConfirmation: confirmation,
  });
  const reviewed = { ...confirmed.ir, revision_state: confirmed.revision_state };
  await a.operate('report', reviewed);
  const second = createClient(base);
  await second.pair(pairing);
  await assert.rejects(second.operate('report', reviewed), { code: 'IR_CONFIRMATION_UNVERIFIED' });
});
