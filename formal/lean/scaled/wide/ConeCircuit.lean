import ConeInputs
import ConePrune
import ConePrepared
namespace ConeCircuit
open HDL Scaled ConeInputs
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def cones : Cones := readCones
private theorem comparison : checkPair cones (source spec) (schedule spec) (schedule actual) = true :=
  Prune.pairEq _ _ _ _ Prepared.referenceEq Prepared.srcEq (by kernelEq)

private theorem main : checkPair cones (source actual) (schedule actual) (order actual) = true :=
  Prune.pairEq _ _ _ _ Prepared.srcEq Prepared.graphEq (by kernelEq)
private theorem board : checkPair cones frozen.2.1.1 frozen.2.1.2 (schedule actual) = true :=
  Prune.pairEq _ _ _ _ Prepared.diagramEq Prepared.srcEq (by kernelEq)
private theorem other : checkPair cones (source spec) (schedule spec) (order spec) = true :=
  Prune.pairEq _ _ _ _ Prepared.referenceEq Prepared.decodedEq (by kernelEq)
private theorem combine (b : Bundle) (cs : Cones) (r : Artifact) (eq : b.2.2.2 = some r)
    (readback : checkPair cs (source b.2.2.1) (schedule b.2.2.1) (order b.2.2.1) = true)
    (diagram : checkPair cs b.2.1.1 b.2.1.2 (schedule b.2.2.1) = true)
    (reference : checkPair cs (source r) (schedule r) (order r) = true)
    (check : checkPair cs (source r) (schedule r) (schedule b.2.2.1) = true) :
    matchesOn b cs = true := by
  unfold matchesOn
  rw [eq]
  exact joint readback (joint diagram (joint reference check))

theorem evidence : matchesOn frozen cones = true :=
  combine frozen cones spec ConeInputs.present main board other comparison

theorem correct : VerifiedOn frozen cones := Scaled.verified _ _ ConeInputs.base evidence
end ConeCircuit
