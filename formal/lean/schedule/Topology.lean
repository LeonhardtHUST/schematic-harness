import Schedule
open Lowering

namespace Schedule
variable {α : Type} [DecidableEq α]

-- Availability is separate from Boolean simulation. Inputs start present,
-- each wire may be defined only once, and only present wires may be read.
def ready (known : State α) (g : Gate α) : Bool :=
  let (op,d,x,y) := g
  !known d && (decide (op < 2) || known x) && (decide (op < 3) || known y)

def ordered : List (Gate α) → State α → Bool
  | [], _ => true
  | g :: gs, known => ready known g && ordered gs (write known g.2.1 true)

private theorem sameAvailability (gs : List (Gate α)) (s t : State α) (eq : ∀ i, s i = t i) :
    ordered gs s = ordered gs t := by
  induction gs generalizing s t with
  | nil => rfl
  | cons g gs ih =>
    obtain ⟨op,d,x,y⟩ := g
    rw [ordered, ordered, ih _ (write t d true)]
    · dsimp only [ready]
      rw [eq d, eq x, eq y]
    · intro j
      unfold write
      rw [eq j]

private theorem pair (g h : Gate α) (gs : List (Gate α)) (s : State α) (ok : Independent g h) :
    ordered (g :: h :: gs) s = ordered (h :: g :: gs) s := by
  obtain ⟨a,d,x,y⟩ := g
  obtain ⟨b,e,u,v⟩ := h
  have independent : Independent (1,d,x,y) (1,e,u,v) := ok
  have tail := sameAvailability gs (write (write s d true) e true) (write (write s e true) d true)
    (commute _ _ s independent)
  obtain ⟨(de : d ≠ e), (du : d ≠ u), (dv : d ≠ v), (ex : e ≠ x), (ey : e ≠ y)⟩ := ok
  have first : ready (write s d true) (b,e,u,v) = ready s (b,e,u,v) := by
    dsimp only [ready, write]
    rw [if_neg (Ne.symm de), if_neg (Ne.symm du), if_neg (Ne.symm dv)]
  have second : ready (write s e true) (a,d,x,y) = ready s (a,d,x,y) := by
    dsimp only [ready, write]
    rw [if_neg de, if_neg (Ne.symm ex), if_neg (Ne.symm ey)]
  dsimp only [ordered]
  rw [first, second, tail]
  cases ready s (a,d,x,y) <;> cases ready s (b,e,u,v) <;> rfl

private theorem swapOrdered (n : Nat) (xs ys : List (Gate α)) (ok : swapAt n xs = some ys)
    (s : State α) : ordered xs s = ordered ys s := by
  induction n generalizing xs ys s with
  | zero =>
    match xs with
    | [] | [_] => contradiction
    | g :: h :: gs =>
      rw [swapAt] at ok
      by_cases independent : Independent g h
      · rw [if_pos independent] at ok
        cases ok
        exact pair g h gs s independent
      · rw [if_neg independent] at ok; contradiction
  | succ n ih =>
    cases xs with
    | nil => contradiction
    | cons g gs =>
      rw [swapAt] at ok
      cases he : swapAt n gs with
      | none => rw [he] at ok; contradiction
      | some rest =>
        rw [he] at ok
        cases ok
        exact congrArg (Bool.and (ready s g)) (ih gs rest he (write s g.2.1 true))

theorem topology (moves : List Nat) (xs ys : List (Gate α))
    (ok : replay moves xs = some ys) (s : State α) : ordered xs s = ordered ys s := by
  induction moves generalizing xs with
  | nil => cases ok; rfl
  | cons n ns ih =>
    rw [replay] at ok
    cases he : swapAt n xs with
    | none => rw [he] at ok; contradiction
    | some zs =>
      rw [he] at ok
      exact (swapOrdered n xs zs he s).trans (ih zs ok)

end Schedule
