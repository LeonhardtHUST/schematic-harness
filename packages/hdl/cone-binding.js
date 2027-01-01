// The runner and workbench must agree on every checked declaration and file.
// Only a local Lean replay checks module bytes and proves the claims.
export const frontend = [
  'Lexer',
  'Grammar',
  'Scalar',
  'Equations',
  'Equivalence',
  'Validation',
  'ReadArtifact',
];
const scaled = ['ConeIndex', 'ConeSchedule', 'ConeTheory', 'ConeFull'];
const targets = [
  'HDL.accepted',
  'HDL.parseScalar',
  'HDL.total',
  'HDL.uniqueOutputs',
  'Scaled.expandEq',
  'Scaled.scheduling',
  'Scaled.readyEq',
  'Scaled.localCorrect',
  'Scaled.observations',
  'Scaled.verified',
  'Scaled.full',
  'ConeInputs.base',
  'ConeCircuit.evidence',
  'ConeCircuit.correct',
  'ConeAudit.binding',
];
const masks = ['Literals.characterizes', 'Literals.matched', 'Literals.localEq'];
const extensions = {
  split: ['ConeSplit.observations', 'ConeSplit.verified'],
  literals: [...masks, 'Literals.observations', 'Literals.verified'],
  parity: [
    ...masks,
    'Parity.collected',
    'Parity.matched',
    'Parity.localEq',
    'Parity.observations',
    'Parity.verified',
  ],
};

export function methodOf(hashes) {
  if (hashes && Object.hasOwn(hashes, 'ConeParity.lean')) return 'parity';
  if (hashes && Object.hasOwn(hashes, 'ConeLiterals.lean')) return 'literals';
  if (hashes && Object.hasOwn(hashes, 'ConeSplit.lean')) return 'split';
}

export const completeGoal = 'ConeCircuit.complete';
export const pinGoals = ['ConeBoard.checkEq', 'ConePins.correct', 'ConePins.binding'];

export function coneGoals(method, wired, complete) {
  const goals = method ? [...targets, 'ConeSplit.localEq', ...extensions[method]] : targets;
  return [...goals, ...(wired ? pinGoals : []), ...(complete ? [completeGoal] : [])];
}

// Only this archived ConeBoard predates ConeLookup. A missing module alone
// must not allow a new receipt to select the legacy reader.
const legacyBoard = '5e7e4488c10cb5d0490e7b828ed869dab69058667e2b45a6a3c5b1d1795b6ee8';

// Each template proves a different condition. Bind the selected checker to
// its ConeCircuit.lean even if all of a specialized checker's extra files
// and goals are missing from the download.
const circuits = {
  scaled: '1bc7a7f6d3ec1771f6ba352839c390fc2cc701023230ef77358d2e938b241418',
  'scaled/wide': 'ff535b68381b86e93d9f0d11902c00206ae08b314554b3f3e465efc539b362ad',
  'scaled/split': '69b5d5255b1107d1ea4060980a19fad040eb63609c3bbe7258b55c38399ecb31',
  'scaled/literals': 'bc58d47defef79ae01ade4beab3dce8135221b1caf0913c0f5b8fd71d4fb9876',
  'scaled/parity': '1bcea05315dbf4574ffedc87dab782a5cd495ddac7ff2db2b250d142c91ca594',
};

// A replay must use the reader and proof modules recorded by the original run.
export function coneChecker({ wired, reference, hashes, method = methodOf(hashes), chunked }) {
  const legacy = wired && hashes?.['ConeBoard.lean'] === legacyBoard;
  if (hashes) chunked = Object.hasOwn(hashes, 'ConeBytes.lean');
  const staged = hashes ? Object.hasOwn(hashes, 'ConeActual.lean') : chunked && reference;
  if ((legacy && chunked) || (method && !staged) || (staged && (!chunked || !reference))) return;
  const board = legacy ? 'scaled/legacy' : chunked ? 'scaled/wide' : 'scaled';
  const circuit = method ? 'scaled/' + method : staged ? 'scaled/wide' : 'scaled';
  const modules = [
    ['frontend', frontend],
    ['scaled', scaled],
    [staged ? 'scaled/wide' : 'scaled', ['ConeInputs']],
    [circuit, ['ConeCircuit']],
    [method ? 'scaled/' + method : 'scaled', ['ConeAudit']],
    ['scaled/split', method ? ['ConeSplit'] : []],
    ['scaled/literals', method === 'literals' || method === 'parity' ? ['ConeLiterals'] : []],
    ['scaled/parity', method === 'parity' ? ['ConeParity'] : []],
    ['scaled/wide', staged ? ['ConeActual', 'ConePrune', 'ConePrepared'] : []],
    ['scaled', chunked ? ['ConeBytes'] : []],
    ['physical', wired ? ['Encoded', 'PinLogic'] : []],
    ['scaled', wired && !legacy ? ['ConeLookup'] : []],
    [board, wired ? ['ConeBoard'] : []],
    ['scaled', wired ? ['ConePins'] : []],
  ];
  return { modules, chunked, circuit };
}

export function validConeAudit({ hashes, goals, complete, physical, source, reference }) {
  if (!hashes) return false;
  const wired = physical !== undefined;
  const expected = coneGoals(methodOf(hashes), wired, complete);
  if (JSON.stringify(goals) !== JSON.stringify(expected)) return false;
  const checker = coneChecker({ wired, reference: reference !== null, hashes });
  if (!checker || hashes['ConeCircuit.lean'] !== circuits[checker.circuit]) return false;
  if (
    checker.circuit === 'scaled/parity' &&
    hashes['ConeParity.lean'] !== '102d3ce33424fcfbfcfc349935160f293758d84b104dfb7a40c6493bd3c6716a'
  )
    return false;
  // Earlier readers applied the threshold to each file separately.
  if (
    !checker.chunked &&
    [source, reference].some(
      (text) => typeof text === 'string' && new TextEncoder().encode(text).length > 6 * 1024,
    )
  )
    return false;
  const names = checker.modules.flatMap(([, list]) => list);
  const values = names.map((name) => hashes[name + '.lean']);
  return (
    Object.keys(hashes).filter((k) => k.endsWith('.lean')).length === names.length &&
    new Set(values).size === names.length &&
    values.every((v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v))
  );
}
