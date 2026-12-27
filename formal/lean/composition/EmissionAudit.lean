import EmissionProof
open Lean Composition CompositionProof EmissionProof

namespace EmissionAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def anyPair := ∀ b m, Composition.Verified b → OutputChecked b m → Emitted b m
def checked := OutputChecked frozen output
def expected := Emitted frozen output

run_cmd do
  for (name,target) in [(``emits,``anyPair),
      (``EmissionProof.evidence,``checked),(``EmissionProof.correct,``expected)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    let defn ← getConstInfoDefn target
    unless th.type == defn.value do throwError "wrong target: {name}"

theorem binding : output = readEmission := rfl

#print axioms Composition.seedKeys
#print axioms Composition.emitStep
#print axioms Composition.emits
#print axioms EmissionProof.evidence
#print axioms EmissionProof.correct
#print axioms binding
end EmissionAudit
