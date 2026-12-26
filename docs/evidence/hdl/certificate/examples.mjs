import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Same port names and first pair as tests/equivalence/sat.test.js.
export function example(kind) {
  const names = ['a.b', 'a_b', 'strange name; #', ...Array.from({ length: 14 }, (_, i) => 'x' + i)];
  const nodes = [];
  let source = names[0];
  for (const name of names.slice(1)) {
    const id = 'stage' + nodes.length;
    nodes.push({ id, op: 'and', args: [source, name] });
    source = id;
  }
  const ports = names.map((name) => ({ name, direction: 'input', width: 1 }));
  ports.push(
    { name: 'Y', direction: 'output', width: 1, source },
    { name: 'copy', direction: 'output', width: 1, source: names[0] },
  );
  const left = { ir_version: 'logic-ir/1.0', module: 'ignored; `include', ports, nodes };
  if (kind === 'balanced') {
    ports.push({ name: 'alias', direction: 'output', width: 1, source });
    const right = structuredClone(left);
    right.nodes = [];
    function combine(xs) {
      if (xs.length === 1) return xs[0];
      const mid = xs.length >> 1;
      const args = [combine(xs.slice(mid)), combine(xs.slice(0, mid))];
      const id = 'pair' + right.nodes.length;
      right.nodes.push({ id, op: 'nand', args }, { id: id + 'n', op: 'not', args: [id] });
      return id + 'n';
    }
    const output = combine(names);
    for (const p of right.ports) if (p.source === source) p.source = output;
    right.nodes.reverse();
    right.ports.reverse();
    return { left, right };
  }
  if (kind !== 'permuted' && kind !== 'changed') throw Error('Invalid example');
  const right = structuredClone(left);
  right.nodes.reverse();
  right.ports.reverse();
  for (const node of right.nodes) node.args.reverse();
  if (kind === 'changed') right.nodes[0].op = 'or';
  return { left, right };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  mkdirSync(out);
  for (const name of ['permuted', 'balanced', 'changed']) {
    for (const [side, graph] of Object.entries(example(name)))
      writeFileSync(join(out, name + '-' + side + '.json'), JSON.stringify(graph, null, 2) + '\n', {
        flag: 'wx',
      });
  }
}
