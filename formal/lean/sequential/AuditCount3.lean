import Count3

open Lean Sequential Count3

namespace AuditCount3

def expectedRefinement := ∀ {Q R I O : Type} (impl : Q → I → Q × O) (spec : R → I → R × O)
  (encode : Q → R), (∀ q i, Prod.map encode id (impl q i) = spec (encode q) i) →
  ∀ q events, (trace impl q events).map (Prod.map encode id) = trace spec (encode q) events
def expectedSteps := ∀ (q : Q) (i : Event),
  Prod.map unsigned id (impl src q i) = spec (unsigned q) i ∧
  Prod.map unsigned id (impl dst q i) = spec (unsigned q) i
def expectedTraces := ∀ (q : Q) (events : List Event),
  (trace (impl src) q events).map (Prod.map unsigned id) = trace spec (unsigned q) events ∧
  (trace (impl dst) q events).map (Prod.map unsigned id) = trace spec (unsigned q) events

run_cmd do
  for (goal, expected) in [(``traceRefines, ``expectedRefinement), (``steps, ``expectedSteps),
                           (``traces, ``expectedTraces)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let target ← getConstInfoDefn expected
    unless th.type == target.value do throwError "wrong target: {goal}"

set_option maxRecDepth 8192 in
theorem binding : frozen = loadCount3 := rfl

#print axioms traceRefines
#print axioms steps
#print axioms traces
#print axioms binding

end AuditCount3
