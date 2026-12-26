import Nested

open Lean Lowering Nested
namespace AuditNested

def laneGoal := ∀ (x m : Bool), (Bool.xor x m && x) = (x && !m)
def bankGoal := ∀ (pairs : List (Bool × Bool)), bank pairs = mask pairs
def expected (p : Program) := ∀ (a b init : State Nat),
  observe p a b init = [a 3 && !b 0, a 2 && !b 1, a 1 && !b 2, a 0 && !b 3]

run_cmd do
  for (goal, target) in [(``lane, ``laneGoal), (``bankCorrect, ``bankGoal)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    unless th.type == (← getConstInfoDefn target).value do throwError "wrong target: {goal}"
  let ty := (← getConstInfoDefn ``expected).value
  for (goal, program) in [(``expandedCorrect, ``expanded), (``packagedCorrect, ``packaged),
      (``assignedCorrect, ``assigned), (``structuralCorrect, ``structural)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    unless th.type == ty.bindingBody!.instantiate1 (mkConst program) do
      throwError "wrong target: {goal}"

set_option maxRecDepth 8192 in
theorem binding : frozen = readNested := rfl

#print axioms lane
#print axioms bankCorrect
#print axioms expandedCorrect
#print axioms packagedCorrect
#print axioms assignedCorrect
#print axioms structuralCorrect
#print axioms binding

end AuditNested
