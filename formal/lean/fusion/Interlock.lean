import VerifyFusion

open Lowering VerifyFusion

namespace Interlock

-- GateDecoder prepends input and output names. Check the exact resulting
-- order independently of the gate numbers and the witness's claims.
theorem interfaceOrder : ports = (["C","B","A"], ["SHARED","INV","TAP","Z","Y"]) := by decide

def initial (a b c : Bool) : State Nat
  | 0 => c
  | 1 => b
  | 2 => a
  | _ => false

def observed (code : List (Gate Nat)) (a b c : Bool) :=
  roots.map (run code (initial a b c))

def specification (a b c : Bool) :=
  [!(b && c), !(a && c), a && c, b && (Bool.xor a c), b && (a || c)]

set_option maxRecDepth 8192
set_option maxHeartbeats 4000000

theorem functional (a b c : Bool) :
    observed before a b c = specification a b c ∧
    observed after a b c = specification a b c := by
  cases a <;> cases b <;> cases c <;> exact ⟨rfl,rfl⟩

end Interlock
