import { readFileSync, statSync } from 'node:fs';
import { parseUniqueJson } from '../packages/core/json-text.js';
import { replayDesign } from '../packages/hdl/design.js';

try {
  const [flag, path] = process.argv.slice(2);
  if (flag !== '--check' || process.argv.length !== 4)
    throw Error('Usage: node scripts/hdl-design.mjs --check FILE.design.json');
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 32 * 1024 * 1024)
    throw Error('Expected a regular file up to 32 MiB');
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  const { format, scope, spec, proofs, binding } = await replayDesign(
    parseUniqueJson(raw, 1_000_000),
    process.env.SCHEMATIC_LEAN || 'lean',
  );
  console.log(
    JSON.stringify({
      status: 'PROVED',
      format,
      scope,
      top: spec.top,
      params: spec.params,
      binding,
      audits: proofs.map(({ suite, goals, axioms }) => ({ suite, goals, axioms })),
    }),
  );
} catch (e) {
  console.error(JSON.stringify({ status: 'UNKNOWN', reason: e.message.slice(0, 500) }));
  process.exitCode = 2;
}
