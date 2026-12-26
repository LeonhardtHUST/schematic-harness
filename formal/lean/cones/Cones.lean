import Lowering

open Lowering

namespace Cones
abbrev Code := List (Gate Nat)
abbrev Wires := List Nat

def agree (xs : Wires) (s t : State Nat) := ∀ i, i ∈ xs → s i = t i

def remove (k : Nat) : Wires → Wires
  | [] => []
  | i :: xs => if k = i then remove k xs else i :: remove k xs

private theorem remains (i d : Nat) (xs : Wires) (hi : i ∈ xs) (hne : i ≠ d) :
    i ∈ remove d xs := by
  induction xs with
  | nil => cases hi
  | cons x xs ih =>
    unfold remove
    cases hi with
    | head => rw [if_neg (Ne.symm hne)]; exact .head _
    | tail _ h =>
      by_cases e : d = x
      · rw [if_pos e]; exact ih h
      · rw [if_neg e]; exact .tail _ (ih h)

-- Read only the operands actually used by the operation. The decoder
-- pads missing operands of constants and inversions with the destination.
def uses (op x y : Nat) (rest : Wires) :=
  if op < 2 then rest else if op = 2 then x :: rest else x :: y :: rest

private theorem current (op x y : Nat) (xs : Wires) (s t : State Nat)
    (h : agree (uses op x y xs) s t) :
    operation op (s x) (s y) = operation op (t x) (t y) := by
  cases op with
  | zero => rfl
  | succ op =>
    cases op with
    | zero => rfl
    | succ op =>
      cases op with
      | zero => exact congrArg Bool.not (h x (.head _))
      | succ k => rw [h x (.head _), h y (.tail _ (.head _))]

private theorem carry (op x y : Nat) (xs : Wires) (s t : State Nat)
    (h : agree (uses op x y xs) s t) : agree xs s t := by
  intro i hi
  cases op with
  | zero => exact h i hi
  | succ op =>
    cases op with
    | zero => exact h i hi
    | succ op =>
      cases op with
      | zero => exact h i (.tail _ hi)
      | succ k => exact h i (.tail _ (.tail _ hi))

def present (i : Nat) : Wires → Bool
  | [] => false
  | x :: xs => if i = x then true else present i xs

private theorem found (i : Nat) (xs : Wires) (h : present i xs = true) : i ∈ xs := by
  induction xs with
  | nil => contradiction
  | cons x xs ih =>
    rw [present] at h
    by_cases e : i = x
    · subst i; exact .head _
    · rw [if_neg e] at h; exact .tail _ (ih h)

private theorem listed (i : Nat) (xs : Wires) (hi : i ∈ xs) : present i xs = true := by
  induction xs with
  | nil => cases hi
  | cons x xs ih =>
    rw [present]
    cases hi with
    | head => rw [if_pos rfl]
    | tail _ h =>
      by_cases e : i = x
      · rw [if_pos e]
      · rw [if_neg e]; exact ih h

-- Scan the program backwards. The result consists of the wires required
-- before the program and the subsequence still needed for the observations.
def prune : Code → Wires → Wires × Code
  | [], out => (out,[])
  | g :: gs, out =>
    let p := prune gs out
    let (op,d,x,y) := g
    if present d p.1 then (uses op x y (remove d p.1), g :: p.2) else p

theorem pruneSound (gs : Code) (out : Wires) (s t : State Nat)
    (h : agree (prune gs out).1 s t) :
    agree out (run gs s) (run (prune gs out).2 t) := by
  induction gs generalizing s t with
  | nil => exact h
  | cons g rest ih =>
    obtain ⟨op,d,x,y⟩ := g
    rw [prune] at h ⊢
    dsimp only at h ⊢
    by_cases hd : present d (prune rest out).1 = true
    · rw [if_pos hd] at h ⊢
      apply ih (step s (op,d,x,y)) (step t (op,d,x,y))
      intro i hi
      dsimp only [step,write]
      by_cases e : i = d
      · rw [if_pos e,if_pos e]; exact current op x y _ s t h
      · rw [if_neg e,if_neg e]
        exact carry op x y _ s t h i (remains i d _ hi e)
    · rw [if_neg hd] at h ⊢
      apply ih (step s (op,d,x,y)) t
      intro i hi
      have ne : i ≠ d := fun e => hd (listed d _ (e ▸ hi))
      dsimp only [step,write]
      rw [if_neg ne]
      exact h i hi

-- A proposed support may contain duplicates or supersets. Check coverage
-- explicitly, including the declared input limit, before enumerating.
def covers (n : Nat) (vars : Wires) : Wires → Bool
  | [] => true
  | x :: xs => (decide (x < n) && present x vars) && covers n vars xs

private theorem both {p q : Bool} (h : (p && q) = true) : p = true ∧ q = true := by
  cases p <;> cases q <;> first | contradiction | exact ⟨rfl,rfl⟩

private theorem covered (n : Nat) (vars xs : Wires) (h : covers n vars xs = true)
    (i : Nat) (hi : i ∈ xs) : i < n ∧ i ∈ vars := by
  induction xs with
  | nil => cases hi
  | cons x xs ih =>
    rw [covers] at h
    cases hi with
    | head => exact ⟨of_decide_eq_true (both (both h).1).1,found i _ (both (both h).1).2⟩
    | tail _ hj => exact ih (both h).2 hj

def allRows (test : State Nat → Bool) : Wires → State Nat → Bool
  | [], s => test s
  | i :: rest, s =>
    allRows test rest (write s i false) && allRows test rest (write s i true)

theorem rowsSound (test : State Nat → Bool) (vars : Wires) (s t : State Nat)
    (h : allRows test vars s = true) :
    ∃ u, test u = true ∧ ∀ i, (i ∈ vars ∨ s i = t i) → u i = t i := by
  induction vars generalizing s with
  | nil =>
    refine ⟨s,h,?_⟩
    intro i hi
    cases hi with
    | inl no => cases no
    | inr e => exact e
  | cons x xs ih =>
    rw [allRows] at h
    have chosen : allRows test xs (write s x (t x)) = true := by
      cases t x with
      | false => exact (both h).1
      | true => exact (both h).2
    obtain ⟨u,hu,ok⟩ := ih _ chosen
    refine ⟨u,hu,?_⟩
    intro i hi
    apply ok i
    by_cases e : i = x
    · subst i
      exact .inr (by unfold write; rw [if_pos rfl])
    · cases hi with
      | inr he => exact .inr (by unfold write; rw [if_neg e,he])
      | inl hm =>
        cases hm with
        | head => exact False.elim (e rfl)
        | tail _ hmem => exact .inl hmem

def checkPair (n : Nat) (a b : Code) (x y : Nat) : Bool :=
  let l := prune a [x]
  let r := prune b [y]
  let vars := (l.1 ++ r.1).eraseDups
  covers n vars l.1 && (covers n vars r.1 &&
    allRows (fun s => decide (run l.2 s x = run r.2 s y)) vars (fun _ => false))

theorem pairSound (n : Nat) (a b : Code) (x y : Nat)
    (h : checkPair n a b x y = true) (s t : State Nat) (inputs : ∀ i, i < n → s i = t i) :
    run a s x = run b t y := by
  unfold checkPair at h
  dsimp only at h
  obtain ⟨left,right,rows⟩ := And.intro (both h).1 (both (both h).2)
  obtain ⟨u,ok,hu⟩ := rowsSound _ _ _ s rows
  have ha : agree (prune a [x]).1 s u := by
    intro i hi
    exact (hu i (.inl (covered _ _ _ left i hi).2)).symm
  have hb : agree (prune b [y]).1 t u := by
    intro i hi
    have bound := covered _ _ _ right i hi
    exact (inputs i bound.1).symm.trans (hu i (.inl bound.2)).symm
  exact (pruneSound a [x] s u ha x (.head _)).trans
    ((of_decide_eq_true ok).trans (pruneSound b [y] t u hb y (.head _)).symm)

def check (n : Nat) (a b : Code) : Wires → Wires → Bool
  | [], [] => true
  | x :: xs, y :: ys => checkPair n a b x y && check n a b xs ys
  | _, _ => false

theorem assemble (n : Nat) (a b : Code) (xs ys : Wires)
    (h : check n a b xs ys = true) (s t : State Nat) (inputs : ∀ i, i < n → s i = t i) :
    xs.map (run a s) = ys.map (run b t) := by
  induction xs generalizing ys with
  | nil => cases ys with
    | nil => rfl
    | cons => contradiction
  | cons x xs ih => cases ys with
    | nil => contradiction
    | cons y ys =>
      rw [check] at h
      rw [List.map,List.map,pairSound _ _ _ _ _ (both h).1 s t inputs,ih ys (both h).2]
end Cones
