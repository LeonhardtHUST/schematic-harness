// Build the ordinary proof first. Check the canonical candidate against that
// very same frozen bundle, pin table and selection in the same fresh directory.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { proveCones } from '../../../packages/hdl/proof-cones.js';
import { literalExamples, specimen, text, verifiedFile } from './specimens.mjs';

const sha = (value) => createHash('sha256').update(value).digest('hex');
const modules = ['ConeText', 'ConeRefText', 'ConeExportText', 'ConeJoint'];
const goals = ['same', 'step', 'canonical', 'joint', 'binding'].map((s) => 'ConeText.' + s);
const hashes = {};
const receipts = {};
const rejected = [];
const selected = process.argv.slice(2);
for (const name of selected.length ? selected : ['pinch96']) {
  const { files, physical } = await specimen(name);
  const archive = verifiedFile(name);
  const record = text(archive);
  const expected = JSON.parse(record);
  const run = await proveCones(
    files,
    { physical, lean: process.env.SCHEMATIC_LEAN || 'lean' },
    async (dir, compile) => {
      for (const module of modules) {
        const file = module + '.lean';
        const source = readFileSync(new URL('./wide/' + file, import.meta.url));
        writeFileSync(join(dir, file), source, { flag: 'wx' });
        hashes[file] = sha(source);
        await compile(module, module === 'ConeJoint' ? goals : []);
      }
      if (['pinch96', 'arbiter16', ...literalExamples].includes(name)) {
        // Same JSON value, different bytes. Require rejection at binding.
        const path = join(dir, 'candidate.json');
        writeFileSync(path, files['candidate.json'] + ' ');
        await assert.rejects(
          compile('ConeJoint', goals),
          (e) => e.code === 1 && /type mismatch[\s\S]*frozen = frozen/.test(e.stdout),
        );
        writeFileSync(path, files['candidate.json']);
        rejected.push(name + ': trailing space in candidate.json');
      }
    },
  );
  assert.equal(run.status, expected.complete ? 'PROVED' : 'PARTIAL', run.reason);
  assert.deepEqual(run.certificate, expected);
  receipts[archive] = sha(record);
}
console.log(
  JSON.stringify({ lean: '4.8.0', goals, axioms: [], hashes, receipts, rejected }, null, 2),
);
