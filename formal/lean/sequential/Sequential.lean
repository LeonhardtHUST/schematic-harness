import Lowering
open Lowering

namespace Sequential

-- Inputs are sampled at events (including an optional asynchronous assertion).
-- Reset has priority over D. The same data sample is used for the observation
-- after the simultaneous state update.
abbrev Circuit := State Nat → State Nat

structure Machine (Q I : Type) where
  seed : Q → I → State Nat
  resetting : I → Bool
  reset : Q
  unpack : List Bool → Q
  drivers : List Nat
  outputs : List Nat

def sample (m : Machine Q I) (c : Circuit) (q : Q) (i : I) : Q × List Bool :=
  let next := if m.resetting i then m.reset
              else m.unpack (m.drivers.map (c (m.seed q i)))
  (next, m.outputs.map (c (m.seed next i)))

def trace (f : Q → I → Q × O) : Q → List I → List (Q × O)
  | _, [] => []
  | q, i :: is =>
    let p := f q i
    p :: trace f p.1 is

universe u v w
theorem traceEq {Q : Type u} {I : Type v} {O : Type w} (f g : Q → I → Q × O) (h : ∀ q i, f q i = g q i)
    (q : Q) (is : List I) : trace f q is = trace g q is := by
  induction is generalizing q with
  | nil => rfl
  | cons i rest ih =>
    rw [trace, trace, h]
    exact congrArg (List.cons (g q i)) (ih (g q i).1)

private theorem readEq (xs : List Nat) (s t : State Nat) (h : ∀ j, s j = t j) :
    xs.map s = xs.map t := by
  induction xs with
  | nil => rfl
  | cons x xs ih => rw [List.map, List.map, h, ih]

theorem sampleEq (m : Machine Q I) (c d : Circuit)
    (h : ∀ s j, c s j = d s j) (q : Q) (i : I) :
    sample m c q i = sample m d q i := by
  unfold sample
  rw [readEq m.drivers _ _ (h (m.seed q i))]
  exact congrArg (Prod.mk _) (readEq m.outputs _ _ (h _))

-- The temporary slots are initialized independently for each evaluation.
-- Even arbitrary stale values in the scratch slots cannot change the trace.
def project (code : List (Gate Slot)) (scratch : State Slot) : Circuit :=
  fun s j => run code (fun w => if w.1 = 0 then s w.2 else scratch w) (0,j)

theorem lowerTrace (m : Machine Q I) (code : List (Gate Nat)) (scratch : State Slot)
    (q : Q) (is : List I) :
    trace (sample m (run code)) q is =
    trace (sample m (project (lower code) scratch)) q is := by
  apply traceEq
  apply sampleEq
  intro s j
  exact (lowerCorrect code s (fun w => if w.1 = 0 then s w.2 else scratch w)
    (fun _ => rfl) j).symm

end Sequential
