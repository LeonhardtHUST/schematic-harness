import ConeInputs
import ConeSplit
import ConePrepared
namespace ConeCircuit
open HDL Scaled ConeInputs
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def cones : Cones := readCones

private theorem prepared (cs : Cones) (m : Module) (p q : Program) {f g : String → Term}
    (ef : expand p = f) (eg : expand q = g) (h : ConeSplit.pair cs m f g = true) :
    ConeSplit.pair cs m (expand p) (expand q) = true := by
  subst f g
  exact h

private theorem comparison :
    ConeSplit.pair cones (source spec) (expand (schedule spec)) (expand (schedule actual)) = true :=
  prepared _ _ _ _ Prepared.referenceEq Prepared.srcEq (by kernelEq)

private theorem main : checkPair cones (source actual) (schedule actual) (order actual) = true :=
  Prune.pairEq _ _ _ _ Prepared.srcEq Prepared.graphEq (by kernelEq)
private theorem board : checkPair cones frozen.2.1.1 frozen.2.1.2 (schedule actual) = true :=
  Prune.pairEq _ _ _ _ Prepared.diagramEq Prepared.srcEq (by kernelEq)
private theorem other : checkPair cones (source spec) (schedule spec) (order spec) = true :=
  Prune.pairEq _ _ _ _ Prepared.referenceEq Prepared.decodedEq (by kernelEq)

theorem evidence : ConeSplit.Evidence frozen spec cones :=
  ⟨ConeInputs.present,main,board,other,comparison⟩

theorem correct : VerifiedOn frozen cones :=
  ConeSplit.verified _ _ _ ConeInputs.base evidence
end ConeCircuit
