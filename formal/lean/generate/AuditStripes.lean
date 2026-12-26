import Stripes

open Lean Lowering Stripes
namespace AuditStripes

def countGoal := ∀ (n k : Nat), (unroll n k).length = n
def connectionGoal := ∀ (n k i : Nat), i < n →
    (unroll n k).get? i = some (k+i, n-i, k+i, n-i)
def stripeGoal := ∀ (x e : Bool), nand (!x) e = (x || !e)
def bankGoal := ∀ (wires : List Connection) (a b : State Nat), bank wires a b = spec wires a b
def actualGoal := actual = unroll 3 0
def actualCountGoal := actual.length = 3
def actualAtGoal := ∀ (i : Nat), i < 3 → actual.get? i = some (i, 3-i, i, 3-i)
def expected (p : Program) := ∀ (a b init : State Nat),
  observe p a b init = [a 3 || !(b 0), a 2 || !(b 1), a 1 || !(b 2)]

run_cmd do
  for (goal, target) in [(``count, ``countGoal), (``connection, ``connectionGoal),
      (``stripe, ``stripeGoal), (``bankCorrect, ``bankGoal),
      (``actualConnections, ``actualGoal), (``actualCount, ``actualCountGoal),
      (``actualAt, ``actualAtGoal)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    unless th.type == (← getConstInfoDefn target).value do throwError "wrong target: {goal}"
  let ty := (← getConstInfoDefn ``expected).value
  for (goal, program) in [(``expandedCorrect, ``expanded), (``packagedCorrect, ``packaged),
      (``assignedCorrect, ``assigned), (``structuralCorrect, ``structural),
      (``gatesCorrect, ``gates), (``gateAssignCorrect, ``gateAssign),
      (``gateStructuralCorrect, ``gateStructural)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    unless th.type == ty.bindingBody!.instantiate1 (mkConst program) do
      throwError "wrong target: {goal}"

set_option maxRecDepth 8192 in
theorem binding : frozen = readStripes := rfl

#print axioms count
#print axioms connection
#print axioms stripe
#print axioms bankCorrect
#print axioms actualConnections
#print axioms actualCount
#print axioms actualAt
#print axioms expandedCorrect
#print axioms packagedCorrect
#print axioms assignedCorrect
#print axioms structuralCorrect
#print axioms gatesCorrect
#print axioms gateAssignCorrect
#print axioms gateStructuralCorrect
#print axioms binding

end AuditStripes
