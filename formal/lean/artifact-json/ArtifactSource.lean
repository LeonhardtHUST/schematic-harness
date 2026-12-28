import ArtifactChunks
import ConeIndex
import ReadTemporal
import ReadSV

namespace SVProof
open SV HDL
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def frozen : SV.Bundle := readSVFiles
theorem scan : lex fuel (raw frozen) = some ((tokens frozen).map ascii) := by temporalEq
theorem parse : (parser (config frozen) fuel).run (tokens frozen) = some (parsed frozen,[]) := by temporalEq
theorem interfaceEq : (parsed frozen).1 = (graph frozen).1 := by temporalEq
theorem moduleEq : (parsed frozen).2.1 = (graph frozen).2.1 := by temporalEq
theorem portsEq : (parsed frozen).2.2.1 = (graph frozen).2.2.1 := by temporalEq
theorem cover : covers (parsed frozen).1 (parsed frozen).2 = true := by temporalEq

theorem certifiedSource : certified (parsed frozen).2 (left frozen) = true := by
  rw [← Scaled.scheduling]; temporalEq
theorem certifiedGraph : certified (graph frozen).2 (right frozen) = true := by
  rw [← Scaled.scheduling]; temporalEq

theorem joined {a b : Bool} (h : a = true ∧ b = true) : (a && b) = true := by
  rw [h.1,h.2]
  rfl

-- Keep substitution and output comparison local to a small group.
-- The final theorem checks *all* remaining names, including wider inputs.
theorem combine {α : Type} (f : α → Bool) (n : Nat) (xs : List α)
    (first : all f (xs.take n) = true) (rest : all f (xs.drop n) = true) :
    all f xs = true := by
  induction n generalizing xs with
  | zero => exact rest
  | succ n ih =>
    cases xs with
    | nil => rfl
    | cons x xs =>
      exact joined ⟨(both first).1,ih xs (both first).2 rest⟩

theorem driverAgreement :
    all (outputsMatch (inputs (parsed frozen).2) (left frozen) (right frozen))
      (outputs (parsed frozen).2) = true := by
  iterate 6
    apply combine _ 8
    · artifactEq
  artifactEq

theorem equationsEq : same (parsed frozen).2 (graph frozen).2 (left frozen) (right frozen) = true := by
  have ins : inputs (parsed frozen).2 = inputs (graph frozen).2 := by unfold inputs; rw [portsEq]
  have outs : outputs (parsed frozen).2 = outputs (graph frozen).2 := by unfold outputs; rw [portsEq]
  unfold same
  rw [certifiedSource,certifiedGraph,driverAgreement,ins,outs,← Scaled.sets Scaled.code,← Scaled.sets Scaled.code]
  temporalEq

theorem evidence : Checked frozen :=
  ⟨scan,parse,interfaceEq,moduleEq,portsEq,cover,equationsEq⟩
end SVProof
