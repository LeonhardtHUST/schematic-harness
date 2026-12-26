import VerifySchedule
open Lowering VerifySchedule VerifyFusion

namespace Shuffle

-- The decoder prepends names. Include the module's deliberately non-alphabetic
-- port order and check each output independent of the optimization witness.
theorem portsCorrect : ports = (["C","A","B"], ["W","Y","Z"]) := by decide

def ordinary (a b c : Bool) (extra : State Nat) : State Nat
  | 0 => c
  | 1 => a
  | 2 => b
  | n => extra n

def lowered (a b c : Bool) (extra : State Slot) : State Slot
  | (0,0) => c
  | (0,1) => a
  | (0,2) => b
  | n => extra n

def expected (a b c : Bool) := [a && c, Bool.xor a b, !(b && (a || c))]

set_option maxRecDepth 8192
set_option maxHeartbeats 4000000

theorem functional (a b c : Bool) (s : State Nat) (t : State Slot) :
    roots.map (run original (ordinary a b c s)) = expected a b c ∧
    roots.map (fun i => run emitted (lowered a b c t) (0,i)) = expected a b c := by
  cases a <;> cases b <;> cases c <;> exact ⟨rfl,rfl⟩

end Shuffle
