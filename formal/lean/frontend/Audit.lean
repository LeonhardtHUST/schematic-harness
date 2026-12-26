import Prove

open Lean HDL UserCircuit
namespace FrontendAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def expected := HDL.Verified UserCircuit.frozen
def expectedCheck := HDL.verify UserCircuit.frozen = true
run_cmd do
  for (name,goal) in [(``UserCircuit.correct,``expected),(``UserCircuit.evidence,``expectedCheck)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    let target ← getConstInfoDefn goal
    unless th.type == target.value do throwError "wrong target: {name}"

theorem binding : frozen = readBundleFiles := rfl
#print axioms HDL.accepted
#print axioms HDL.complete
#print axioms HDL.unique
#print axioms HDL.recognizes
#print axioms HDL.deterministic
#print axioms HDL.parseScalar
#print axioms HDL.total
#print axioms HDL.uniqueOutputs
#print axioms HDL.buildEq
#print axioms HDL.sameCorrect
#print axioms HDL.validateTokens
#print axioms HDL.validate
#print axioms HDL.verified
#print axioms UserCircuit.evidence
#print axioms UserCircuit.correct
#print axioms binding
end FrontendAudit
