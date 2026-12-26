import Hosts

open Lean Lowering Hosts
namespace AuditHosts

def halfGoal (p : Program) := ∀ (a b : Bool) (init : State Nat),
  half p a b init = a.toNat + b.toNat
def mixedGoal (p : Program) := ∀ (a b c : Bool) (init : State Nat),
  mixed p a b c init = table a b c

run_cmd do
  for (goal, graph, spec) in [
      (``halfInputCorrect, ``halfInput, ``halfGoal),
      (``halfAssignCorrect, ``halfAssign, ``halfGoal),
      (``halfStructuralCorrect, ``halfStructural, ``halfGoal),
      (``nandInputCorrect, ``nandInput, ``halfGoal),
      (``nandAssignCorrect, ``nandAssign, ``halfGoal),
      (``nandStructuralCorrect, ``nandStructural, ``halfGoal),
      (``mixedInputCorrect, ``mixedInput, ``mixedGoal),
      (``mixedAssignCorrect, ``mixedAssign, ``mixedGoal),
      (``mixedStructuralCorrect, ``mixedStructural, ``mixedGoal)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let target := (← getConstInfoDefn spec).value.bindingBody!.instantiate1 (mkConst graph)
    unless th.type == target do throwError "wrong target: {goal}"

set_option maxRecDepth 8192 in
theorem binding : frozen = readHosts := rfl

#print axioms halfInputCorrect
#print axioms halfAssignCorrect
#print axioms halfStructuralCorrect
#print axioms nandInputCorrect
#print axioms nandAssignCorrect
#print axioms nandStructuralCorrect
#print axioms mixedInputCorrect
#print axioms mixedAssignCorrect
#print axioms mixedStructuralCorrect
#print axioms binding

end AuditHosts
