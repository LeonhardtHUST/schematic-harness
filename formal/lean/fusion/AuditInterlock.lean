import Interlock

open Lean Interlock VerifyFusion

def expectedPorts := ports = (["C","B","A"], ["SHARED","INV","TAP","Z","Y"])
def expectedFunction := ∀ (a b c : Bool), observed before a b c = specification a b c ∧
  observed after a b c = specification a b c

run_cmd do
  for (goal, expected) in [(``interfaceOrder, ``expectedPorts), (``functional, ``expectedFunction)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let target ← getConstInfoDefn expected
    unless th.type == target.value do throwError "wrong target: {goal}"

#print axioms interfaceOrder
#print axioms functional
