import VerifySchedule
import ScheduleTrace

open Lowering Sequential ScheduleTrace VerifyFusion VerifySchedule
namespace ShuffleTrace

abbrev Q := Bool × Bool
-- none is an asynchronous assertion. some rst_n samples reset on an edge.
abbrev Event := Option Bool × Bool

-- Inputs C, A, B occupy addresses 0, 1, 2. Outputs are W, Y, Z.
theorem interfaceOrder : ports = (["C","A","B"], ["W","Y","Z"]) ∧
    roots = [3,5,8] ∧ pairs = [(7,8)] := by decide

def machine : Machine Q Event where
  seed q e := fun j => match j with
    | 0 => e.2
    | 1 => q.1
    | 2 => q.2
    | _ => false
  resetting e := !(e.1.getD false)
  reset := (false,true)
  unpack xs := (xs.getD 0 false, xs.getD 1 false)
  drivers := [8,5]
  outputs := [3]

theorem covered : protectedCut roots machine = true := by decide

def spec (q : Q) (e : Event) : Q × List Bool :=
  let next := if e.1.getD false then (!(q.2 && (q.1 || e.2)), Bool.xor q.1 q.2)
              else (false,true)
  (next, [next.1 && e.2])

set_option maxRecDepth 8192
set_option maxHeartbeats 4000000

theorem steps (q : Q) (e : Event) : sample machine (run original) q e = spec q e := by
  obtain ⟨a,b⟩ := q
  obtain ⟨r,c⟩ := e
  cases r with
  | none => cases a <;> cases b <;> cases c <;> decide
  | some reset => cases reset <;> cases a <;> cases b <;> cases c <;> decide

theorem traces (scratch : State Slot) (q : Q) (events : List Event) :
    trace (sample machine (run original)) q events = trace spec q events ∧
    trace (sample machine (project emitted scratch)) q events = trace spec q events := by
  have source := traceEq _ _ steps q events
  refine ⟨source, Eq.trans (Eq.symm ?_) source⟩
  apply composeTrace roots original prepared blocks emitted dead pre mid post _ admissible _ _
    _ machine covered scratch q events
  · rw [matchesRule.1]
    exact initial
  · rw [matchesRule.2.1]
    exact between
  · rw [← expansion]
    exact readback
  · intro j hj
    -- The actual omitted suffix only writes spare, address 6.
    by_cases he : j = 6
    · subst j; contradiction
    · have neq : ((0,j) : Slot) ≠ (0,6) := fun h => he (congrArg Prod.snd h)
      change (decide (((0,j) : Slot) ≠ (0,6)) && true) = true
      rw [decide_eq_true neq]
      rfl

-- If an unreported D taps aa (address 7), the fusion removes its driver.
-- The post-optimization slot retains the seed's false value. Output W still
-- passes the combinational check at every input, yet differs after the edge.
def missing := { machine with drivers := [7,5] }
def pulse : List Event := [(none,true), (some true,true)]
def lost := sample missing (project emitted (fun _ => false))
def kept := sample missing (run original)

theorem omittedDriver :
    covers roots missing.outputs = true ∧ protectedCut roots missing = false ∧
    trace kept (true,false) pulse = [((false,true),[false]), ((true,true),[true])] ∧
    trace lost (true,false) pulse = [((false,true),[false]), ((false,true),[false])] := by decide

end ShuffleTrace
