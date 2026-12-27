import SVProof
import TemporalProof

namespace TemporalLink
open Lean SV Temporal
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def file := TemporalProof.frozen
def bundle := SVProof.frozen

theorem mode : (config bundle).1 = file.vector := rfl
theorem machine : SV.graph bundle = file.graph := by temporalEq

theorem decoded : Decodes file.ir file.params (config bundle).1 (SV.graph bundle) := by
  rw [mode,machine]
  exact TemporalProof.evidence

-- Both existing theorems are instantiated with one IR. In particular the
-- decoder in the trace claim cannot pick another graph with the same ports.
def Linked (f : Reading) (b : SV.Bundle) : Prop :=
  SV.Verified b ∧ Decodes f.ir f.params (config b).1 (SV.graph b) ∧
  ∀ a, Decodes f.ir f.params (config b).1 a →
    ∀ q es, Sequential.trace (step (parsed b).1 (left b)) q es =
      Sequential.trace (step a.1 (right b)) q es

theorem correct : Linked file bundle :=
  ⟨SVProof.correct, decoded, fun _ h q es => Temporal.traces decoded SVProof.correct h q es⟩

def target := Linked file bundle
run_cmd do
  let .thmInfo th ← getConstInfo ``correct | throwError "expected joint theorem"
  unless th.type == (← getConstInfoDefn ``target).value do throwError "wrong joint target"

theorem binding : bundle = readSVFiles ∧ file = readTemporalFiles ∧
    (file.ir,file.params) = rawTemporalFiles := ⟨rfl,rfl,rfl⟩

#print axioms SVProof.correct
#print axioms TemporalProof.evidence
#print axioms Temporal.traces
#print axioms mode
#print axioms TemporalLink.machine
#print axioms decoded
#print axioms correct
#print axioms binding
end TemporalLink
