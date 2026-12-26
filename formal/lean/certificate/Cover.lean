import Lowering
open Lowering

namespace Cover

-- Internal values are unknown until assigned. A leaf is accepted only when
-- every pair of observed wires has a common, forced Boolean value.
abbrev Store := Nat → Option Bool
abbrev Code := List (Gate Nat)
abbrev Program := Code × List Nat

def represents (p : Option Bool) (v : Bool) := p.getD v = v
def models (p : Store) (s : State Nat) := ∀ j, represents (p j) (s j)

-- Enumerate only the four completions of a single primitive gate.
def force (op : Nat) (x y : Option Bool) : Option Bool :=
  let f := fun a b => operation op (x.getD a) (y.getD b)
  let z := f false false
  if ((decide (f false true = z) && decide (f true false = z)) &&
      decide (f true true = z)) then some z else none

private theorem both {a b : Bool} (ok : (a && b) = true) : a = true ∧ b = true := by
  cases a <;> cases b <;> first | contradiction | exact ⟨rfl,rfl⟩

theorem gateSound (op : Nat) (x y : Option Bool) (a b : Bool)
    (hx : represents x a) (hy : represents y b) :
    represents (force op x y) (operation op a b) := by
  let f := fun a b => operation op (x.getD a) (y.getD b)
  let z := f false false
  let check := ((decide (f false true = z) && decide (f true false = z)) &&
    decide (f true true = z))
  change represents (if check then some z else none) _
  by_cases ok : check = true
  · rw [if_pos ok]
    have all (i j : Bool) : f i j = z := by
      cases i <;> cases j
      · rfl
      · exact of_decide_eq_true (both (both ok).1).1
      · exact of_decide_eq_true (both (both ok).1).2
      · exact of_decide_eq_true (both ok).2
    change z = operation op a b
    have eq := (all a b).symm
    dsimp only [f] at eq
    unfold represents at hx hy
    rw [hx, hy] at eq
    exact eq
  · rw [if_neg ok]; rfl

def assign (p : Store) (i : Nat) (v : Option Bool) : Store :=
  fun j => if j = i then v else p j

-- Resolve each gate before continuing. Otherwise kernel reduction would
-- duplicate its entire fan-in on every partial-value lookup.
private def eager (v : Option Bool) (next : Option Bool → Store) : Store :=
  match v with
  | none => next none
  | some false => next (some false)
  | some true => next (some true)

private theorem eagerEq (v : Option Bool) (next : Option Bool → Store) :
    eager v next = next v := by
  cases v with
  | none => rfl
  | some b => cases b <;> rfl

def propagate : Code → Store → Store
  | [], p => p
  | (op,d,x,y) :: gs, p => eager (force op (p x) (p y)) fun v =>
    propagate gs (assign p d v)

theorem propagateSound (code : Code) (p : Store) (s : State Nat) (ok : models p s) :
    models (propagate code p) (run code s) := by
  induction code generalizing p s with
  | nil => exact ok
  | cons g gs ih =>
    obtain ⟨op,d,x,y⟩ := g
    rw [propagate,eagerEq,run]
    apply ih
    intro j
    dsimp only [assign, step, write]
    by_cases hd : j = d
    · rw [if_pos hd, if_pos hd]
      exact gateSound _ _ _ _ _ (ok x) (ok y)
    · rw [if_neg hd, if_neg hd]; exact ok j

def agree : Option Bool → Option Bool → Bool
  | some a, some b => decide (a = b)
  | _,_ => false

def observed (p q : Store) : List Nat → List Nat → Bool
  | [], [] => true
  | x :: xs, y :: ys => agree (p x) (q y) && observed p q xs ys
  | _,_ => false

private theorem forced (x y : Option Bool) (a b : Bool) (ok : agree x y = true)
    (ha : represents x a) (hb : represents y b) : a = b := by
  cases x with
  | none => contradiction
  | some v =>
    cases y with
    | none => contradiction
    | some w =>
      change v = a at ha
      change w = b at hb
      exact ha.symm.trans ((of_decide_eq_true ok).trans hb)

theorem observedSound (p q : Store) (s t : State Nat) (xs ys : List Nat)
    (hp : models p s) (hq : models q t) (ok : observed p q xs ys = true) :
    xs.map s = ys.map t := by
  induction xs generalizing ys with
  | nil => cases ys with
    | nil => rfl
    | cons _ _ => contradiction
  | cons x xs ih =>
    cases ys with
    | nil => contradiction
    | cons y ys =>
      rw [observed] at ok
      rw [List.map,List.map,forced _ _ _ _ (both ok).1 (hp x) (hq y),ih ys (both ok).2]

inductive Tree where
  | leaf
  | split (i : Nat) (low high : Tree)

def verify (width : Nat) (lhs rhs : Program) : Tree → Store → Bool
  | .leaf, p => observed (propagate lhs.1 p) (propagate rhs.1 p) lhs.2 rhs.2
  | .split i lo hi, p => (decide (i < width) &&
    verify width lhs rhs lo (assign p i (some false))) &&
    verify width lhs rhs hi (assign p i (some true))

private theorem fix (p : Store) (s : State Nat) (j : Nat) (h : models p s) :
    models (assign p j (some (s j))) s := by
  intro i
  unfold assign
  by_cases hi : i = j
  · subst i; rw [if_pos rfl]; rfl
  · rw [if_neg hi]; exact h i

theorem sound (width : Nat) (lhs rhs : Program) (tree : Tree) (p : Store)
    (ok : verify width lhs rhs tree p = true)
    (s t : State Nat) (hp : models p s) (hq : models p t)
    (inputs : ∀ i, i < width → s i = t i) :
    lhs.2.map (run lhs.1 s) = rhs.2.map (run rhs.1 t) := by
  induction tree generalizing p with
  | leaf =>
    exact observedSound _ _ _ _ _ _
      (propagateSound lhs.1 p s hp) (propagateSound rhs.1 p t hq) ok
  | split i lo hi left right =>
    rw [verify] at ok
    have a := fix p s i hp
    have b := fix p t i hq
    rw [← inputs i (of_decide_eq_true (both (both ok).1).1)] at b
    cases hv : s i with
    | false => rw [hv] at a b; exact left _ (both (both ok).1).2 a b
    | true => rw [hv] at a b; exact right _ (both ok).2 a b

end Cover
