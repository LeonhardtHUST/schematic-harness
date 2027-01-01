import ArtifactCut
import IndexedOutputs
import ConeSchedule
import ReadTemporal

namespace SVProof
open SV HDL
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

theorem scan : lex fuel (raw frozen) = some ((tokens frozen).map ascii) := by temporalEq
theorem interfaceEq : (parsed frozen).1 = (graph frozen).1 := by temporalEq
theorem moduleEq : (parsed frozen).2.1 = (graph frozen).2.1 := by temporalEq
theorem portsEq : (parsed frozen).2.2.1 = (graph frozen).2.2.1 := by temporalEq
theorem cover : covers (parsed frozen).1 (parsed frozen).2 = true := by
  rw [covers, ← Scaled.inclusion Scaled.code, ← Scaled.inclusion Scaled.code]
  temporalEq

private theorem joinChecks {a b : Bool} (x : a = true) (y : b = true) :
    (a && b) = true := by rw [x,y]; rfl

-- A source may interleave register and output writes. Check each of the
-- six scheduling conditions independently to bound kernel memory.
theorem certifiedSource : certified (parsed frozen).2 (left frozen) = true := by
  rw [← Scaled.scheduling,Scaled.scheduled]
  iterate 5
    apply joinChecks
    · artifactEq
  artifactEq
theorem certifiedGraph : certified (graph frozen).2 (right frozen) = true := by
  rw [← Scaled.scheduling]
  apply Scaled.readyEq
  temporalEq

theorem driverAgreement :
    all (outputsMatch (inputs (parsed frozen).2) (left frozen) (right frozen))
      (outputs (parsed frozen).2) = true := by
  rw [← Scaled.indexedOutputs]
  temporalEq

theorem equationsEq : same (parsed frozen).2 (graph frozen).2 (left frozen) (right frozen) = true := by
  have ins : inputs (parsed frozen).2 = inputs (graph frozen).2 := by unfold inputs; rw [portsEq]
  have outs : outputs (parsed frozen).2 = outputs (graph frozen).2 := by unfold outputs; rw [portsEq]
  unfold same
  rw [certifiedSource,certifiedGraph,driverAgreement,ins,outs,← Scaled.sets Scaled.code,← Scaled.sets Scaled.code]
  temporalEq

theorem evidence : Checked frozen :=
  ⟨scan,parse,interfaceEq,moduleEq,portsEq,cover,equationsEq⟩
end SVProof
