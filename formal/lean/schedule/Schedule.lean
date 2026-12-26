import Fusion
open Lowering

namespace Schedule

variable {α : Type} [DecidableEq α]

-- GateDecoder pads an absent input with the gate's own destination.
-- Thus these five comparisons also work for constants and unary gates.
def Independent (g h : Gate α) : Prop :=
  g.2.1 ≠ h.2.1 ∧ g.2.1 ≠ h.2.2.1 ∧ g.2.1 ≠ h.2.2.2 ∧
  h.2.1 ≠ g.2.2.1 ∧ h.2.1 ≠ g.2.2.2

instance (g h : Gate α) : Decidable (Independent g h) := by
  unfold Independent
  infer_instance

-- Work pointwise to keep these proofs independent of function extensionality.
theorem commute (g h : Gate α) (s : State α) (ok : Independent g h) (i : α) :
    step (step s g) h i = step (step s h) g i := by
  obtain ⟨a,d,x,y⟩ := g
  obtain ⟨b,e,u,v⟩ := h
  obtain ⟨(de : d ≠ e), (du : d ≠ u), (dv : d ≠ v), (ex : e ≠ x), (ey : e ≠ y)⟩ := ok
  dsimp only [step, write]
  rw [if_neg (Ne.symm du), if_neg (Ne.symm dv), if_neg (Ne.symm ex), if_neg (Ne.symm ey)]
  by_cases he : i = e
  · subst i
    rw [if_pos rfl, if_neg (Ne.symm de), if_pos rfl]
  · rw [if_neg he, if_neg he]

def swapAt : Nat → List (Gate α) → Option (List (Gate α))
  | 0, g :: h :: gs => if Independent g h then some (h :: g :: gs) else none
  | n+1, g :: gs => (swapAt n gs).map (g :: ·)
  | _, _ => none

private theorem sameRead (xs : List (Gate α)) (s t : State α)
    (h : ∀ i, s i = t i) (i : α) : run xs s i = run xs t i := by
  induction xs generalizing s t with
  | nil => exact h i
  | cons g gs ih =>
    obtain ⟨a,d,x,y⟩ := g
    apply ih (step s (a,d,x,y)) (step t (a,d,x,y))
    intro j
    dsimp only [step, write]
    rw [h x, h y, h j]

theorem swapCorrect (n : Nat) (xs ys : List (Gate α))
    (ok : swapAt n xs = some ys) (s : State α) (i : α) :
    run xs s i = run ys s i := by
  induction n generalizing xs ys s with
  | zero =>
    match xs with
    | [] | [_] => contradiction
    | g :: h :: gs =>
      rw [swapAt] at ok
      by_cases independent : Independent g h
      · rw [if_pos independent] at ok
        change some _ = some ys at ok
        cases ok
        exact sameRead gs _ _ (commute g h s independent) i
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
        exact ih gs rest he (step s g)

def replay : List Nat → List (Gate α) → Option (List (Gate α))
  | [], xs => some xs
  | n :: ns, xs => (swapAt n xs).bind (replay ns)

theorem replayCorrect (moves : List Nat) (xs ys : List (Gate α))
    (ok : replay moves xs = some ys) (s : State α) (i : α) :
    run xs s i = run ys s i := by
  induction moves generalizing xs with
  | nil => cases ok; rfl
  | cons n ns ih =>
    rw [replay] at ok
    cases he : swapAt n xs with
    | none => rw [he] at ok; contradiction
    | some zs =>
      rw [he] at ok
      exact (swapCorrect n xs zs he s i).trans (ih zs ok)

-- Move unused instructions to the end before erasing them. Reads of an
-- observable value are harmless in this suffix, writes are forbidden.
def untouched (i : α) : List (Gate α) → Bool
  | [] => true
  | g :: gs => decide (i ≠ g.2.1) && untouched i gs

theorem discard (live dead : List (Gate α)) (s : State α) (i : α)
    (ok : untouched i dead = true) : run (live ++ dead) s i = run live s i := by
  induction live generalizing s with
  | cons g _ ih => exact ih (step s g)
  | nil =>
    change run dead s i = s i
    induction dead generalizing s with
    | nil => rfl
    | cons g rest ih =>
      obtain ⟨a,d,x,y⟩ := g
      change (decide (i ≠ d) && untouched i rest) = true at ok
      cases hd : decide (i ≠ d) with
      | false => rw [hd] at ok; contradiction
      | true =>
        rw [hd] at ok
        rw [run, ih ok _]
        dsimp only [step, write]
        exact if_neg (of_decide_eq_true hd)

-- Reorder three times: expose single-use pairs, choose a new schedule after
-- contraction, then match emitter/readback order and isolate dead logic.
theorem compose (outputs : List Nat) (original prepared : List (Gate Nat))
    (blocks : List Fusion.Block) (emitted dead : List (Gate Slot))
    (pre mid post : List Nat)
    (start : replay pre original = some (Fusion.source blocks))
    (ok : Fusion.safe outputs blocks = true)
    (next : replay mid (Fusion.target blocks) = some prepared)
    (finish : replay post (lower prepared) = some (emitted ++ dead))
    (s : State Nat) (t : State Slot) (agree : Agree s t)
    (i : Nat) (out : outputs.contains i = true) (silent : untouched (0,i) dead = true) :
    run original s i = run emitted t (0,i) :=
  (replayCorrect _ _ _ start s i).trans <|
  (Fusion.preserves _ _ s ok i out).trans <|
  (replayCorrect _ _ _ next s i).trans <|
  (lowerCorrect _ s t agree i).symm.trans <|
  (replayCorrect _ _ _ finish t (0,i)).trans <|
  discard emitted dead t (0,i) silent

end Schedule
