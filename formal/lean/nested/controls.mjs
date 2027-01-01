import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { artifactGoals, nestedGoals } from '../../../packages/hdl/design-binding.js';
import { tokenizeVerilog } from '../../../packages/hdl/read-verilog.js';
import { expected } from '../temporal-json/kernel.mjs';

export function nestedControls({ files, hints, wires, path, write, lean, behavior }) {
  const rejected = [];
  const original = { ...files, 'hints.json': hints, 'wires.json': JSON.stringify(wires) };
  for (const name of ['NestedSyntax.lean', 'PipelineAudit.lean'])
    original[name] = readFileSync(path(name), 'utf8');
  function change(label, patch, check) {
    for (const [name, text] of Object.entries(patch)) {
      assert.notEqual(text, original[name]);
      write(name, text);
    }
    try {
      check();
    } finally {
      for (const name of Object.keys(patch)) write(name, original[name]);
    }
    rejected.push(label);
  }
  const reject =
    (pattern, checker = 'NestedAudit') =>
    () =>
      assert.match(lean([checker + '.lean'], 1), pattern);
  change(
    'stale source',
    { 'source.sv': files['source.sv'] + '\n' },
    // Large right-hand sides may exceed Lean's pretty-printer budget.
    reject(
      /error: type mismatch\s+rfl\s+has type\s+files = files : Prop\s+but is expected to have type/,
    ),
  );
  change('wrong override', { 'parameters.json': '{"W":4}' }, reject(/parameters disagree/));
  for (const [label, alter] of [
    ['repeated private path', (row, prior) => (row.path = prior.path)],
    ['aliased state', (row, prior) => (row.state = prior.state)],
    ['clock binding', (row) => (row.connections.clk = 'r')],
    ['default width', (row) => (row.parameters.N = 3)],
  ]) {
    const rows = JSON.parse(files['instances.json']);
    assert.equal(rows.at(-1).path, 'panel.fixed.last.hi.b');
    alter(rows.at(-1), rows.at(-2));
    change(label, { 'instances.json': JSON.stringify(rows) }, reject(/instance bindings disagree/));
  }
  // Rewrite the source and its tokens together. A cached subtree from the
  // other sibling is invalid both for a changed clock and a wrong width.
  for (const [label, from, to] of [
    ['cross-layer clock', '.clk(c)', '.clk(r)'],
    ['inherited wrong width', 'rack fixed', 'rack #(.W(W)) fixed'],
  ]) {
    const source = files['source.sv'].replace(from, to);
    const tokens = tokenizeVerilog(source, { hierarchy: true, sequential: true, ranges: true })
      .slice(0, -1)
      .map((t) => t.text);
    change(
      label,
      { 'source.sv': source, 'hints.json': JSON.stringify({ ...JSON.parse(hints), tokens }) },
      reject(/nested hierarchy rejected/),
    );
  }
  // Ask Lean to refute the modified graph itself, independently of JS
  // preflight or a stale digest.
  const ir = JSON.parse(files['sequential.json']);
  const last = ir.core.registers.at(-1);
  assert.equal(last.name, 'fixed__last__hi__b__q_0');
  assert.equal(last.reset, 0);
  last.reset = 1;
  change('last reset bit', { 'sequential.json': JSON.stringify(ir) }, () =>
    assert.equal(lean(['NestedReset.lean']), expected(['NestedReset.rejected'])),
  );
  change(
    'stale wires',
    { 'wires.json': original['wires.json'] + '\n' },
    reject(/but is expected to have type\s+board =/, 'ArtifactAudit'),
  );
  const diagram = JSON.parse(files['diagram.json']);
  const pins = diagram.components.find((c) => c.id === 'U29').terminals;
  assert.equal(pins[2], 'D57');
  pins[2] = 'D56';
  change(
    'rewired U29.2',
    { 'diagram.json': JSON.stringify(diagram), 'hints.json': original['wires.json'] },
    reject(
      /\(kernel\) declaration type mismatch[\s\S]*fastDriver frozen\.wires/,
      'ArtifactDrivers',
    ),
  );
  // Keep the decoded files unchanged. Reusing a sibling's body or proving
  // only half the binding must fail even with an empty list of axioms.
  change(
    'swapped leaf witness',
    { 'NestedSyntax.lean': original['NestedSyntax.lean'].replace('alternate.2.2', 'primary.2.2') },
    reject(/\(kernel\) declaration type mismatch[\s\S]*ParseStep\.body/, 'NestedSyntax'),
  );
  change(
    'weakened binding',
    {
      'PipelineAudit.lean': original['PipelineAudit.lean'].replace(
        /^theorem binding .+$/m,
        'theorem binding : request = readRequest := rfl',
      ),
    },
    reject(/wrong target: PipelineAudit\.binding/, 'PipelineAudit'),
  );
  assert.equal(lean(['PipelineAudit.lean']), expected(behavior.goals));
  assert.equal(lean(['NestedAudit.lean']), expected(nestedGoals));
  assert.equal(lean(['ArtifactAudit.lean']), expected(artifactGoals));
  return rejected;
}
