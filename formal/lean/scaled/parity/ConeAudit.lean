import ConeCircuit

open Lean HDL Scaled ConeInputs ConeCircuit
namespace ConeAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def expectedBase := Scaled.base frozen = true
def expectedEvidence := Parity.Evidence frozen spec cones
def expected := VerifiedOn frozen cones

def matchRule := ∀ a b, Parity.same a b = true → ∀ s, eval s a = eval s b
def completeRule := ∀ b r cs, Scaled.base b = true → Parity.Evidence b r cs → VerifiedOn b cs
def bound := frozen = readBundleFiles ∧ cones = readCones

theorem binding : frozen = readBundleFiles ∧ cones = readCones := ⟨rfl,rfl⟩

run_cmd do
  for (name, goal) in [(``ConeInputs.base,``expectedBase),(``evidence,``expectedEvidence),
      (``Parity.matched,``matchRule),(``Parity.verified,``completeRule),
      (``correct,``expected),(``binding,``bound)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    let target ← getConstInfoDefn goal
    unless th.type == target.value do throwError "wrong target: {name}"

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
#print axioms Parity.collected
#print axioms Parity.matched
#print axioms Parity.localEq
#print axioms Parity.observations
#print axioms Parity.verified
