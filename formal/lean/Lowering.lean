-- Namespace 0 contains every original wire. The other three namespaces
-- contain the three fresh local wires of a four-NAND XOR implementation.
namespace Lowering

abbrev Slot := Nat × Nat
abbrev Gate (α : Type) := Nat × α × α × α
abbrev State (α : Type) := α → Bool

def nand (a b : Bool) := !(a && b)

def operation : Nat → Bool → Bool → Bool
  | 0 => fun _ _ => false
  | 1 => fun _ _ => true
  | 2 => fun a _ => !a
  | 3 => Bool.and
  | 4 => nand
  | 5 => Bool.or
  | 6 => fun a b => !(a || b)
  | _ => Bool.xor

def write [DecidableEq α] (s : State α) (dst : α) (v : Bool) : State α :=
  fun w => if w = dst then v else s w

def step [DecidableEq α] (s : State α) (g : Gate α) :=
  let (op, dst, x, y) := g
  write s dst (operation op (s x) (s y))

def run [DecidableEq α] : List (Gate α) → State α → State α
  | [], s => s
  | g :: gs, s => run gs (step s g)

def expand (g : Gate Nat) : List (Gate Slot) :=
  let (op, d, x, y) := g
  if op = 7 then
    [(4, (1,d), (0,x), (0,y)), (4, (2,d), (0,x), (1,d)),
     (4, (3,d), (0,y), (1,d)), (4, (0,d), (2,d), (3,d))]
  else [(op, (0,d), (0,x), (0,y))]

def lower : List (Gate Nat) → List (Gate Slot)
  | [] => []
  | g :: rest => expand g ++ lower rest

theorem fourNand (a b : Bool) :
    nand (nand a (nand a b)) (nand b (nand a b)) = Bool.xor a b := by
  cases a <;> cases b <;> rfl

def Agree (s : State Nat) (t : State Slot) := ∀ i, t (0,i) = s i

private theorem update (s : State Nat) (t : State Slot) (d : Nat) (a b : Bool)
    (h : Agree s t) (v : b = a) : Agree (write s d a) (write t (0,d) b) := by
  intro i
  unfold write
  by_cases hi : i = d
  · subst i
    rw [if_pos rfl, if_pos rfl, v]
  · rw [if_neg hi, if_neg (show (0,i) ≠ (0,d) from fun he => hi (congrArg Prod.snd he)), h]

theorem expandCorrect (s : State Nat) (t : State Slot) (g : Gate Nat)
    (h : Agree s t) : Agree (step s g) (run (expand g) t) := by
  obtain ⟨op,d,x,y⟩ := g
  by_cases hx : op = 7
  · subst op
    unfold expand
    dsimp only
    rw [if_pos rfl]
    unfold run step
    apply update
    · intro i
      change t (0,i) = s i
      exact h i
    · dsimp only [step, write]
      repeat rw [if_pos rfl]
      change nand (nand (t (0,x)) (nand (t (0,x)) (t (0,y))))
        (nand (t (0,y)) (nand (t (0,x)) (t (0,y)))) = Bool.xor (s x) (s y)
      rw [fourNand, h, h]
  · unfold expand
    dsimp only
    rw [if_neg hx]
    apply update _ _ _ _ _ h
    change operation op (t (0,x)) (t (0,y)) = operation op (s x) (s y)
    rw [h, h]

private theorem append (xs ys : List (Gate Slot)) (s : State Slot) :
    run (xs ++ ys) s = run ys (run xs s) := by
  induction xs generalizing s with
  | nil => rfl
  | cons g _ ih => exact ih (step s g)

theorem lowerCorrect (code : List (Gate Nat)) (s : State Nat) (t : State Slot)
    (h : Agree s t) : Agree (run code s) (run (lower code) t) := by
  induction code generalizing s t with
  | nil => exact h
  | cons g gs ih =>
    rw [lower, append, run]
    exact ih _ _ (expandCorrect s t g h)

#print axioms fourNand
#print axioms expandCorrect
#print axioms lowerCorrect

end Lowering
