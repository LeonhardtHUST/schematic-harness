import ConeCircuit

open Lean HDL Scaled ConeInputs ConeCircuit
namespace ConeAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def expectedBase := Scaled.base frozen = true
def expectedEvidence := Literals.Evidence frozen spec cones
def expected := VerifiedOn frozen cones

run_cmd do
  for (name, goal) in [(``ConeInputs.base,``expectedBase),(``evidence,``expectedEvidence),
      (``correct,``expected)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    let target ← getConstInfoDefn goal
    unless th.type == target.value do throwError "wrong target: {name}"

theorem binding : frozen = readBundleFiles ∧ cones = readCones := ⟨rfl,rfl⟩
#print axioms HDL.accepted
#print axioms HDL.parseScalar
#print axioms HDL.total
#print axioms HDL.uniqueOutputs
#print axioms Scaled.expandEq
#print axioms Scaled.scheduling
#print axioms Scaled.readyEq
#print axioms Scaled.localCorrect
#print axioms Scaled.observations
#print axioms Scaled.verified
#print axioms Scaled.full
#print axioms ConeInputs.base
#print axioms ConeCircuit.evidence
#print axioms ConeCircuit.correct
#print axioms binding
end ConeAudit
#print axioms ConeSplit.localEq
#print axioms Literals.characterizes
#print axioms Literals.matched
#print axioms Literals.localEq
#print axioms Literals.observations
#print axioms Literals.verified
