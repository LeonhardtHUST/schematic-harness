// Shared by IR admission, confirmation and the Client projection. A target
// is a literal opaque string, not a dotted path into arbitrary objects.
export function crossingTargetOwners(ids) {
  const owners = new Map();
  for (const id of ids) {
    if (typeof id !== 'string' || !id) continue;
    for (const target of [id, `crossings.${id}`, `observations.crossings.${id}`]) {
      // Even a resolved observation participates: two entries cannot share
      // evidence for one target string. Never prefer one spelling over another.
      owners.set(target, owners.has(target) ? null : id);
    }
  }
  return owners;
}

export function isOpenCrossingQuestion(status) {
  return status === undefined || status === 'unresolved';
}

/** Keys only a crossing observation may carry; an uncertainty repeating them
 * could later be mistaken for a confirmed crossing record. */
export const CROSSING_ONLY_FIELDS = Object.freeze([
  'wire_a',
  'wire_b',
  'xy',
  'resolution',
  'geometry',
  'dot',
  'bridge',
  'endpoint_touches_other_wire',
  'user_confirmation',
  'evidence_strength',
  'reason',
]);

/** Fields that record a human decision, never a Reader observation. */
export const HUMAN_REVIEW_FIELDS = Object.freeze(['user_confirmation', 'resolution_status']);

// The protocol verifies the session-issued records. Here verify their meaning
// for the electrical graph, retaining the history of resolved observations.
export function hasOpenQuestions(ir) {
  if (!ir.uncertainties?.length) return false;
  const crossings = new Map((ir.observations?.crossings ?? []).map((x) => [x.id, x]));
  const owners = crossingTargetOwners(crossings.keys());
  return ir.uncertainties.some(({ target, resolution_status }) => {
    const crossing = crossings.get(owners.get(target));
    return (
      !crossing?.user_confirmation ||
      !['connected', 'disconnected'].includes(resolution_status) ||
      crossing.resolution !== resolution_status
    );
  });
}
