import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createService } from '../../apps/server/index.js';
import { createClient } from '../../packages/client/index.js';
import { compareLogic } from '../../packages/equivalence/index.js';
import { readVerilog } from '../../packages/hdl/read-verilog.js';

// Opt in only for a reviewed checkout. No installed DSH runtime or profile is used.
const repo = process.env.SCHEMATIC_DSH_REPO;
if (repo) {
  assert.ok(isAbsolute(repo), 'SCHEMATIC_DSH_REPO must be an absolute path');
  const host = (name) => import(pathToFileURL(join(repo, 'src', 'host', name)));
  const { createOperations } = await host('operations.js');
  const { createClient: documentClient } = await host('harness-client.js');
  const source = readFileSync(
    new URL('../../docs/evidence/hdl/examples/half.v', import.meta.url),
    'utf8',
  );

  for (const mode of ['gates', 'packages'])
    test(
      'DSH document bridge preserves half-adder ' + mode + ' across a layout revision',
      async (t) => {
        const { server, pairing } = createService();
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        t.after(() => {
          server.closeAllConnections();
          server.close();
        });
        const base = 'http://127.0.0.1:' + server.address().port;
        const web = createClient(base);
        await web.pair(pairing);
        const { ir, contract, logic, status } = await web.operate('import_verilog', undefined, {
          source,
          mode,
        });
        assert.equal(status, 'PASS');
        const row = await web.save({ title: 'half', project: { ir } });
        const { code } = await web.call('invite', { id: row.id });
        const { operate } = createOperations({
          ctx: {},
          active: new Set(),
          readConfig: () => ({}),
          documentClient: () => documentClient(base),
        });
        const agent = { id: 'test' };
        const human = { agent, humanCommand: true };
        const pair = { action: 'document_pair', options: { code } };
        assert.equal((await operate(pair, { agent })).error.code, 'PAIRING_DENIED');
        assert.equal((await operate(pair, human)).ok, true);
        const { data } = await operate({ action: 'document_get' }, human);
        assert.deepEqual(data.ir, ir);
        assert.deepEqual(data.layout, row.project.layout);
        const { id, revision, layout } = data;
        layout.parts[0].x += 24;
        const save = { action: 'document_save', options: { id, revision, layout }, ir: data.ir };
        assert.equal((await operate(save, human)).data.revision, 2);
        assert.equal((await operate(save, human)).error.code, 'REVISION_CONFLICT');
        const updated = await web.get(id);
        assert.equal(updated.revision, 2);
        assert.deepEqual(updated.project, { ir, layout });
        for (const style of ['assign', 'structural']) {
          const result = await web.operate('verilog', updated.project.ir, { contract, style });
          assert.equal(result.source_execution, 'not-executed');
          assert.deepEqual(compareLogic(logic, readVerilog(result.source).logic), {
            status: 'PASS',
            checked: 4,
          });
        }
      },
    );
}
