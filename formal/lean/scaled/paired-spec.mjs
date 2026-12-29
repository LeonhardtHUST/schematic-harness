// Exercise the saved-document API on loopback with an in-memory workspace.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createService } from '../../../apps/server/index.js';
import { createClient } from '../../../packages/client/index.js';
import { importVerilog } from '../../../packages/hdl/import.js';
import { checkBinding } from '../../../packages/workbench/verification.js';
import { examples, text, verifiedFile } from './specimens.mjs';

const [name = 'arbiter15'] = process.argv.slice(2);
assert.ok(examples.includes(name));
const { ir, contract } = importVerilog(text(name + '.v'), 'gates');
const reference = text(name + '.spec.v');
const expected = JSON.parse(text(verifiedFile(name)));
const { server, pairing } = createService();
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const client = createClient('http://127.0.0.1:' + server.address().port);
  await client.pair(pairing);
  const saved = await client.save({ title: name, project: { ir } });
  const { id, revision } = saved;
  const options = { style: 'structural', contract, reference, revision, prove: true };
  const data = await client.verifyDocument(id, options);
  const { readback, comparison, generated } = data.verification;
  assert.equal(generated.status, expected.complete ? 'PROVED' : 'PARTIAL', generated.reason);
  assert.equal(generated.scope, 'diagram-export-reference');
  await checkBinding(data, ir, options, saved);
  assert.deepEqual(generated.certificate, expected);
  await assert.rejects(
    checkBinding(data, ir, { ...options, reference: reference + ' ' }, saved),
    /不匹配/,
  );
  const next = await client.save({ id, revision, title: name + ' v2', project: saved.project });
  await assert.rejects(checkBinding(data, ir, options, next), /不匹配/);
  await assert.rejects(client.verifyDocument(id, options), { code: 'REVISION_CONFLICT' });
  console.log(
    JSON.stringify({
      name,
      revision,
      next: next.revision,
      readback: readback.status,
      comparison: comparison.status,
      status: generated.status,
      scope: generated.scope,
      goals: generated.certificate.goals.length,
    }),
  );
} finally {
  server.closeAllConnections();
  server.close();
}
