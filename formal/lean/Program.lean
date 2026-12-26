-- Straight-line instructions from a sorted, scalar Yosys netlist.
-- A missing second operand denotes NOT. A present one denotes AND.
abbrev Instruction := Nat × Option Nat
abbrev Program := List Instruction × Nat × Nat

namespace Circuit

inductive Term where
  | a | b | cin
  | inv (x : Term)
  | conj (x y : Term)

def eval (a b cin : Bool) : Term → Bool
  | .a => a
  | .b => b
  | .cin => cin
  | .inv x => !(eval a b cin x)
  | .conj x y => eval a b cin x && eval a b cin y

structure Ops (α : Type) where
  inv : α → α
  conj : α → α → α

def symbolic : Ops Term := ⟨Term.inv, Term.conj⟩
def concrete : Ops Bool := ⟨Bool.not, Bool.and⟩

def step (ops : Ops α) (wires : List α) (gate : Instruction) : Option α :=
  match wires.get? gate.1 with
  | none => none
  | some x =>
    match gate.2 with
    | none => some (ops.inv x)
    | some j => (wires.get? j).map (ops.conj x)

def run (ops : Ops α) (s c : Nat) : List Instruction → List α → Option (α × α)
  | [], wires =>
    match wires.get? s, wires.get? c with
    | some sum, some carry => some (sum, carry)
    | _, _ => none
  | i :: rest, wires =>
    match step ops wires i with
    | none => none
    | some x => run ops s c rest (wires ++ [x])

def parse (p : Program) := run symbolic p.2.1 p.2.2 p.1 [.a, .b, .cin]

def interpret (a b cin : Bool) (out : Term × Term) :=
  (eval a b cin out.1, eval a b cin out.2)

theorem step_correct (a b cin : Bool) (w : List Term) (i : Instruction) :
    (step symbolic w i).map (eval a b cin) =
    step concrete (w.map (eval a b cin)) i := by
  unfold step
  rw [List.get?_map]
  cases w.get? i.1 with
  | none => rfl
  | some x =>
    cases i.2 with
    | none => rfl
    | some j =>
      change ((w.get? j).map (symbolic.conj x)).map (eval a b cin) =
        ((w.map (eval a b cin)).get? j).map (concrete.conj (eval a b cin x))
      rw [List.get?_map]
      cases w.get? j <;> rfl

-- Keep the trust budget empty, including for the list extension step.
private theorem map_push (f : Term → Bool) (w : List Term) (x : Term) :
    (w ++ [x]).map f = w.map f ++ [f x] := by
  induction w with
  | nil => rfl
  | cons t ts ih => exact congrArg (List.cons (f t)) ih

theorem run_correct (a b cin : Bool) (s c : Nat) (code : List Instruction) (w : List Term) :
    (run symbolic s c code w).map (interpret a b cin) =
    run concrete s c code (w.map (eval a b cin)) := by
  induction code generalizing w with
  | nil =>
    rw [run, run, List.get?_map, List.get?_map]
    cases w.get? s <;> cases w.get? c <;> rfl
  | cons i rest ih =>
    rw [run, run, ← step_correct]
    cases step symbolic w i with
    | none => rfl
    | some x =>
      have h := ih (w ++ [x])
      rw [map_push] at h
      exact h

end Circuit

def execute (p : Program) (a b cin : Bool) :=
  Circuit.run Circuit.concrete p.2.1 p.2.2 p.1 [a, b, cin]

-- Includes failure for malformed references. Does not cover JSON or Yosys.
theorem parseCorrect (p : Program) (a b cin : Bool) :
    (Circuit.parse p).map (Circuit.interpret a b cin) = execute p a b cin :=
  Circuit.run_correct a b cin p.2.1 p.2.2 p.1 [.a, .b, .cin]

#print axioms parseCorrect
