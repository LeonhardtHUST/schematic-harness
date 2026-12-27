import NestedEmission
open Lean Composition NestedProof NestedEmission

namespace OutputAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def anyPair := ∀ b tree m, Nested.Verified b tree → OutputChecked b m → Nested.Emitted b tree m
def checked := OutputChecked frozen output
def expected := Nested.Emitted frozen t output

run_cmd do
  for (name,target) in [(``Nested.emits,``anyPair),
      (``NestedEmission.evidence,``checked),(``NestedEmission.correct,``expected)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    let defn ← getConstInfoDefn target
    unless th.type == defn.value do throwError "wrong target: {name}"

theorem binding : output = readEmission := rfl

#print axioms Composition.seedKeys
#print axioms Composition.emitStep
#print axioms Nested.emits
#print axioms NestedEmission.evidence
#print axioms NestedEmission.correct
#print axioms binding
end OutputAudit
