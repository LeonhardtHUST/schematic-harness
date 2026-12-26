import Lowering

open Lowering

namespace Fusion

-- Each contraction consumes two consecutive source instructions and emits
-- one target instruction. "kept" may itself have arbitrary fanout.
inductive Block where
  | keep (g : Gate Nat)
  | fuse (removed kept x y : Nat)

def source : List Block → List (Gate Nat)
  | [] => []
  | .keep g :: rest => g :: source rest
  | .fuse d k x y :: rest => (3,d,x,y) :: (2,k,d,k) :: source rest

def target : List Block → List (Gate Nat)
  | [] => []
  | .keep g :: rest => g :: target rest
  | .fuse _ k x y :: rest => (4,k,x,y) :: target rest

def witness : List Block → List (Nat × Nat)
  | [] => []
  | .keep _ :: rest => witness rest
  | .fuse d k _ _ :: rest => (d,k) :: witness rest

def unused (d : Nat) : List (Gate Nat) → Bool
  | [] => true
  | (_,_,x,y) :: gs => (decide (x ≠ d) && decide (y ≠ d)) && unused d gs

def safe (outputs : List Nat) : List Block → Bool
  | [] => true
  | .keep _ :: rest => safe outputs rest
  | .fuse d _ _ _ :: rest =>
    (!outputs.contains d && unused d (source rest)) && safe outputs rest

-- Keep the proof constructive even on Lean versions where helper lemmas
-- about Boolean equality use propositional extensionality.
private theorem both {a b : Bool} (h : (a && b) = true) : a = true ∧ b = true := by
  cases a <;> cases b <;> first | contradiction | exact ⟨rfl,rfl⟩

def ExceptWire (d : Nat) (s t : State Nat) := ∀ i, i ≠ d → s i = t i

theorem localStep (d k x y : Nat) (s : State Nat) :
    ExceptWire d (step (step s (3,d,x,y)) (2,k,d,k)) (step s (4,k,x,y)) := by
  intro i hi
  unfold step
  dsimp only [operation, nand, write]
  rw [if_pos rfl, if_neg hi]

-- A difference on one wire cannot propagate through a suffix which
-- never reads that wire. No single-assignment assumption is needed.
theorem noPropagation (d : Nat) (gs : List (Gate Nat)) (s t : State Nat)
    (h : ExceptWire d s t) (u : unused d gs = true) :
    ExceptWire d (run gs s) (run gs t) := by
  induction gs generalizing s t with
  | nil => exact h
  | cons g gs ih =>
    obtain ⟨op,k,x,y⟩ := g
    have hgs := both u
    have hxy := both hgs.1
    apply ih _ _ _ hgs.2
    intro i hi
    dsimp only [step, write]
    rw [h x (of_decide_eq_true hxy.1), h y (of_decide_eq_true hxy.2), h i hi]

theorem preserves (outputs : List Nat) (bs : List Block) (s : State Nat)
    (h : safe outputs bs = true) (i : Nat) (hi : outputs.contains i = true) :
    run (source bs) s i = run (target bs) s i := by
  induction bs generalizing s with
  | nil => rfl
  | cons b bs ih =>
    cases b with
    | keep g => exact ih (step s g) h
    | fuse d k x y =>
      have rest := both h
      have dead := both rest.1
      have ne : i ≠ d := by
        intro he
        subst i
        have hd := dead.1
        rw [hi] at hd
        contradiction
      exact (noPropagation d (source bs) _ _ (localStep d k x y s) dead.2 i ne).trans
        (ih (step s (4,k,x,y)) rest.2)

end Fusion
