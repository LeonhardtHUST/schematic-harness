import VerifyLowering

open Lean Lowering Check
namespace AuditLowering

-- Check the exact targets before reduction. Re-read the JSON independently
-- of the .olean in which the two concrete theorems were compiled.
def replacement := ∀ (code : List (Gate Nat)) (s : State Nat) (t : State Slot),
    Agree s t → Agree (run code s) (run (lower code) t)
def actualRule := actual.2 = lower actual.1
def actualBehavior := ∀ (s : State Nat) (t : State Slot),
    Agree s t → Agree (run actual.1 s) (run actual.2 t)

run_cmd do
  for (goal, expected) in [(``lowerCorrect, ``replacement), (``matchesRule, ``actualRule),
                           (``preserves, ``actualBehavior)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let target ← getConstInfoDefn expected
    unless th.type == target.value do throwError "wrong target: {goal}"

set_option maxRecDepth 8192 in
theorem binding : frozen = readWitness := rfl

#print axioms lowerCorrect
#print axioms matchesRule
#print axioms preserves
#print axioms binding

end AuditLowering
