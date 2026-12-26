import Topology
import ScheduleTrace
open Lowering Schedule Sequential ScheduleTrace

namespace CSE

abbrev Code := List (Gate Nat)
abbrev Map := Nat → Nat

def rename (f : Map) (g : Gate Nat) : Gate Nat :=
  let (op,d,x,y) := g
  (op,f d,f x,f y)

def flip (g : Gate Nat) : Gate Nat :=
  let (op,d,x,y) := g
  (op,d,y,x)

-- A class may be reused by any number of consumers. Its value must be
-- available in the final store, with neither operand subsequently modified.
def stable (g : Gate Nat) (rest : Code) : Bool :=
  let (op,d,x,y) := g
  untouched d rest &&
  ((decide (op < 2) || (decide (x ≠ d) && untouched x rest)) &&
   (decide (op < 3) || (decide (y ≠ d) && untouched y rest)))

def occurs (g : Gate Nat) : Code → Bool
  | [] => false
  | h :: rest =>
    (((decide (g = h) || (decide (3 ≤ h.1) && decide (g = flip h))) &&
       stable h rest) || occurs g rest)

private theorem both {a b : Bool} (h : (a && b) = true) : a = true ∧ b = true := by
  cases a <;> cases b <;> first | contradiction | exact ⟨rfl,rfl⟩

private theorem either {a b : Bool} (h : (a || b) = true) : a = true ∨ b = true := by
  cases a <;> cases b <;> first | contradiction | exact .inl rfl | exact .inr rfl

private theorem required {op n : Nat} {b : Bool} (h : (decide (op < n) || b) = true)
    (need : n ≤ op) : b = true := by
  cases either h with
  | inl lt => exact False.elim (Nat.not_lt_of_ge need (of_decide_eq_true lt))
  | inr ok => exact ok

private theorem sameOp (op : Nat) (a b c d : Bool)
    (x : 2 ≤ op → a = c) (y : 3 ≤ op → b = d) :
    operation op a b = operation op c d := by
  match op with
  | 0 | 1 => rfl
  | 2 => rw [x (by decide)]; rfl
  | n+3 =>
    rw [x (Nat.le_trans (by decide : 2 ≤ 3) (Nat.le_add_left 3 n)), y (Nat.le_add_left 3 n)]

theorem commute (op : Nat) (x y : Bool) (ok : 3 ≤ op) :
    operation op x y = operation op y x := by
  match op with
  | 0 | 1 | 2 => contradiction
  | 3 | 4 | 5 | 6 | _+7 => cases x <;> cases y <;> rfl

def realizes (s : State Nat) (g : Gate Nat) : Prop :=
  s g.2.1 = operation g.1 (s g.2.2.1) (s g.2.2.2)

private theorem atHead (h : Gate Nat) (rest : Code) (s : State Nat)
    (ok : stable h rest = true) : realizes (run (h :: rest) s) h := by
  obtain ⟨op,d,x,y⟩ := h
  let t := step s (op,d,x,y)
  have read (z : Nat) (hz : (decide (z ≠ d) && untouched z rest) = true) :
      s z = run rest t z := by
    have eq : run rest t z = t z := discard [] rest t z (both hz).2
    rw [eq]
    exact (if_neg (of_decide_eq_true (both hz).1)).symm
  dsimp only [stable] at ok
  change run rest t d = operation op (run rest t x) (run rest t y)
  have last : run rest t d = t d := discard [] rest t d (both ok).1
  have written : t d = operation op (s x) (s y) := if_pos rfl
  rw [last, written]
  exact sameOp _ _ _ _ _
    (fun h => read x (required (both (both ok).2).1 h))
    (fun h => read y (required (both (both ok).2).2 h))

theorem value (g : Gate Nat) (target : Code) (s : State Nat)
    (ok : occurs g target = true) : realizes (run target s) g := by
  induction target generalizing s with
  | nil => contradiction
  | cons h rest ih =>
    rw [occurs] at ok
    cases either ok with
    | inr later => exact ih (step s h) later
    | inl here =>
      have found := atHead h rest s (both here).2
      cases either (both here).1 with
      | inl same => rw [of_decide_eq_true same]; exact found
      | inr swapped =>
        rw [of_decide_eq_true (both swapped).2]
        obtain ⟨op,d,x,y⟩ := h
        exact Eq.trans found (commute op _ _ (of_decide_eq_true (both swapped).1))

-- An alias table f relates the source store to the final target store.
-- Only defined wires participate. The destination program may have a
-- different valid schedule and fewer nodes.
def available : Code → State Nat → State Nat
  | [], known => known
  | g :: gs, known => available gs (write known g.2.1 true)

def checked (f : Map) (target : Code) : Code → Bool
  | [] => true
  | g :: gs => occurs (rename f g) target && checked f target gs

def agree (f : Map) (known s t : State Nat) := ∀ j, known j = true → s j = t (f j)

theorem simulation (f : Map) (source target : Code) (known s t : State Nat)
    (top : ordered source known = true) (ok : checked f target source = true)
    (initial : agree f known s (run target t)) :
    agree f (available source known) (run source s) (run target t) := by
  induction source generalizing known s with
  | nil => exact initial
  | cons g gs ih =>
    obtain ⟨op,d,x,y⟩ := g
    rw [ordered] at top
    rw [checked] at ok
    apply ih _ _ (both top).2 (both ok).2
    have gate := value _ target t (both ok).1
    have hdr := (both top).1
    dsimp only [ready] at hdr
    intro j hj
    dsimp only [step, write]
    by_cases hd : j = d
    · subst j
      rw [if_pos rfl]
      apply Eq.trans _ gate.symm
      exact sameOp _ _ _ _ _
        (fun h => initial x (required (both (both hdr).1).2 h))
        (fun h => initial y (required (both hdr).2 h))
    · rw [if_neg hd]
      dsimp only [write] at hj
      rw [if_neg hd] at hj
      exact initial j hj

def valid (inputs roots : List Nat) (f : Map) (source target : Code) : Bool :=
  let known := fun j => inputs.contains j
  (ordered source known && checked f target source) &&
  (inputs.all (fun j => decide (f j = j) && untouched j target) &&
   roots.all (available source known))

private theorem member (xs : List Nat) (p : Nat → Bool) (i : Nat)
    (all : xs.all p = true) (mem : xs.contains i = true) : p i = true := by
  induction xs with
  | nil => contradiction
  | cons j js ih =>
    change (p j && js.all p) = true at all
    change ((i == j) || js.contains i) = true at mem
    cases either mem with
    | inl same => rw [Nat.eq_of_beq_eq_true same]; exact (both all).1
    | inr rest => exact ih (both all).2 rest

theorem preserves (inputs roots : List Nat) (f : Map) (source target : Code)
    (ok : valid inputs roots f source target = true) (s : State Nat)
    (j : Nat) (out : roots.contains j = true) :
    run source s j = run target s (f j) := by
  dsimp only [valid] at ok
  apply simulation f source target _ s s (both (both ok).1).1 (both (both ok).1).2
    _ j (member _ _ _ (both (both ok).2).2 out)
  intro i hi
  have fixed := member _ _ _ (both (both ok).2).1 hi
  rw [of_decide_eq_true (both fixed).1]
  exact (Schedule.discard [] target s i (both fixed).2).symm

def projected (f : Map) (target : Code) : Circuit := fun s j => run target s (f j)

theorem traces (inputs roots : List Nat) (f : Map) (source target : Code)
    (ok : valid inputs roots f source target = true)
    (m : Machine Q I) (cover : protectedCut roots m = true) (q : Q) (events : List I) :
    trace (sample m (run source)) q events =
      trace (sample m (projected f target)) q events :=
  traceEq _ _ (sampleRoots roots m _ _ cover (preserves inputs roots f source target ok)) q events

end CSE
