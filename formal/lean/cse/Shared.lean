import VerifyCSE
open Lowering Sequential ScheduleTrace VerifyCSE

namespace Shared

abbrev Q := Bool × Bool
abbrev Event := Option Bool × Bool

def expectedShape : Shape :=
  ("shared", ["b","a","c"], ["p","p_copy","seen","first","last"], ["a","b"],
    [0,1], ["clk","rst_n","c","p","p_copy","seen","first","last"],
    "clk","posedge","rst_n","async",0)

theorem interfaceOrder : shape = expectedShape ∧ roots = [4,6,7,8,4,1,0] ∧
    aliases = [(4,3),(6,5),(8,7)] := ⟨rfl,rfl,rfl⟩

-- The first two roots are the D drivers in register order. Each remaining
-- index is an observable port, including repeated indexes after reduction.
def machine (rs : List Nat) : Machine Q Event where
  seed q e := fun j => match j with
    | 0 => q.2
    | 1 => q.1
    | 2 => e.2
    | _ => false
  resetting e := !(e.1.getD false)
  reset := (false,true)
  unpack xs := (xs.getD 0 false, xs.getD 1 false)
  drivers := rs.take 2
  outputs := rs.drop 2

def spec (q : Q) (e : Event) :=
  let c := e.2
  let next := if e.1.getD false then (Bool.xor q.1 c, Bool.xor q.2 c) else (false,true)
  let seen := Bool.xor next.1 c
  let p := seen && Bool.xor next.2 c
  (next, [p,p,seen,next.1,next.2])

def before := sample (machine roots) (run source)
def after := sample (machine actual.2) (run actual.1)

set_option maxRecDepth 8192
set_option maxHeartbeats 6000000

theorem covered : protectedCut roots (machine roots) = true := by decide

theorem steps (q : Q) (e : Event) : before q e = spec q e := by
  obtain ⟨a,b⟩ := q
  obtain ⟨r,c⟩ := e
  cases r with
  | none => cases a <;> cases b <;> cases c <;> decide
  | some reset => cases reset <;> cases a <;> cases b <;> cases c <;> decide

theorem traces (q : Q) (events : List Event) :
    trace before q events = trace spec q events ∧ trace after q events = trace spec q events := by
  have left := traceEq _ _ steps q events
  have eq := CSE.traces inputs roots redirect source actual.1 legal.2 (machine roots) covered q events
  refine ⟨left, Eq.trans ?_ (eq.symm.trans left)⟩
  unfold after
  rw [bound.2]
  apply traceEq
  intro s i
  rfl

end Shared
