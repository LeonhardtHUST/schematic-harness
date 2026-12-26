import Shuffle
open Lean Lowering VerifySchedule VerifyFusion Shuffle

namespace AuditShuffle
def interfaceGoal := ports = (["C","A","B"], ["W","Y","Z"])
def functionGoal := ∀ (a b c : Bool) (s : State Nat) (t : State Slot),
    roots.map (run original (ordinary a b c s)) = expected a b c ∧
    roots.map (fun i => run emitted (lowered a b c t) (0,i)) = expected a b c

run_cmd do
  for (goal, target) in [(``portsCorrect, ``interfaceGoal), (``functional, ``functionGoal)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let defn ← getConstInfoDefn target
    unless th.type == defn.value do throwError "wrong target: {goal}"

#print axioms portsCorrect
#print axioms functional
end AuditShuffle
