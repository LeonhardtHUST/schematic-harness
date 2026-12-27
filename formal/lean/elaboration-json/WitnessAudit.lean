import WitnessProof
open Lean Hierarchy.Design WitnessProof
namespace WitnessAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def witnessGoal := Witness.decode frozen.1.1 = some (layout frozen)
def graphGoal := Witness.graph frozen.1.2 = some (HDL.decoded (candidate frozen))
def finalGoal := WitnessProof.Verified frozen
run_cmd do
  for (n,t) in [(``WitnessProof.witness,``witnessGoal),
                (``WitnessProof.logic,``graphGoal),(``WitnessProof.correct,``finalGoal)] do
    let .thmInfo th ← getConstInfo n | throwError "expected theorem: {n}"
    unless th.type == (← getConstInfoDefn t).value do throwError "wrong target: {n}"

theorem binding : frozen = readDesign := rfl

#print axioms Temporal.lossless
#print axioms Temporal.done
#print axioms Witness.full
#print axioms Witness.exactDecode
#print axioms Witness.exactGraph
#print axioms Witness.unique
#print axioms Hierarchy.Design.verified
#print axioms WitnessProof.witness
#print axioms WitnessProof.logic
#print axioms WitnessProof.correct
#print axioms binding

end WitnessAudit
