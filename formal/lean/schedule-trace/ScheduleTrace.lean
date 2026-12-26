import Schedule
import Sequential
open Lowering Sequential Schedule

namespace ScheduleTrace

def covers (roots : List Nat) : List Nat → Bool
  | [] => true
  | j :: js => roots.contains j && covers roots js

def protectedCut (roots : List Nat) (m : Machine Q I) :=
  covers roots m.drivers && covers roots m.outputs

private theorem both {a b : Bool} (h : (a && b) = true) : a = true ∧ b = true := by
  cases a <;> cases b <;> first | contradiction | exact ⟨rfl,rfl⟩

private theorem observations (roots js : List Nat) (s t : State Nat)
    (seen : covers roots js = true) (eq : ∀ j, roots.contains j = true → s j = t j) :
    js.map s = js.map t := by
  induction js with
  | nil => rfl
  | cons j rest ih =>
    rw [covers] at seen
    rw [List.map, List.map, eq j (both seen).1, ih (both seen).2]

-- The optimizer need not preserve the rest of the store. Reads of D use
-- the old seed, while observable outputs use the simultaneously updated Q.
theorem sampleRoots (roots : List Nat) (m : Machine Q I) (c d : Circuit)
    (cover : protectedCut roots m = true)
    (eq : ∀ s j, roots.contains j = true → c s j = d s j) (q : Q) (i : I) :
    sample m c q i = sample m d q i := by
  unfold protectedCut at cover
  unfold sample
  rw [observations _ _ _ _ (both cover).1 (eq (m.seed q i))]
  exact congrArg (Prod.mk _) (observations _ _ _ _ (both cover).2 (eq _))

theorem composeTrace (roots : List Nat) (original prepared : List (Gate Nat))
    (blocks : List Fusion.Block) (emitted dead : List (Gate Slot)) (pre mid post : List Nat)
    (start : replay pre original = some (Fusion.source blocks))
    (ok : Fusion.safe roots blocks = true)
    (next : replay mid (Fusion.target blocks) = some prepared)
    (finish : replay post (lower prepared) = some (emitted ++ dead))
    (silent : ∀ j, roots.contains j = true → untouched (0,j) dead = true)
    (m : Machine Q I) (cover : protectedCut roots m = true)
    (scratch : State Slot) (q : Q) (events : List I) :
    trace (sample m (run original)) q events =
      trace (sample m (project emitted scratch)) q events := by
  apply traceEq
  apply sampleRoots roots _ _ _ cover
  intro s j out
  exact compose roots original prepared blocks emitted dead pre mid post start ok next finish
    s (fun w => if w.1 = 0 then s w.2 else scratch w) (fun _ => rfl) j out (silent j out)

end ScheduleTrace
