import VerifySchedule

open Lean Lowering Schedule VerifyFusion VerifySchedule

namespace AuditSchedule

def localGoal := ∀ {α : Type} [DecidableEq α] (g h : Gate α) (s : State α), Independent g h → ∀ i,
  step (step s g) h i = step (step s h) g i
def swapGoal := ∀ {α : Type} [DecidableEq α] (n : Nat) (xs ys : List (Gate α)), swapAt n xs = some ys →
  ∀ (s : State α) i, run xs s i = run ys s i
def repeatGoal := ∀ {α : Type} [DecidableEq α] (moves : List Nat) (xs ys : List (Gate α)), replay moves xs = some ys →
  ∀ (s : State α) i, run xs s i = run ys s i
def topologyGoal := ∀ {α : Type} [DecidableEq α] (moves : List Nat) (xs ys : List (Gate α)),
  replay moves xs = some ys → ∀ (s : State α), ordered xs s = ordered ys s
def discardGoal := ∀ {α : Type} [DecidableEq α] (live dead : List (Gate α)) (s : State α) (i : α),
  untouched i dead = true → run (live ++ dead) s i = run live s i
def composeGoal := ∀ (outputs : List Nat) (original prepared : List (Gate Nat))
  (blocks : List Fusion.Block) (emitted dead : List (Gate Slot)) (pre mid post : List Nat),
  replay pre original = some (Fusion.source blocks) → Fusion.safe outputs blocks = true →
  replay mid (Fusion.target blocks) = some prepared →
  replay post (lower prepared) = some (emitted ++ dead) →
  ∀ (s : State Nat) (t : State Slot), Agree s t →
  ∀ i, outputs.contains i = true → untouched (0,i) dead = true →
  run original s i = run emitted t (0,i)
def linkedGoal := VerifySchedule.frozen.1.2.2.2.2 = VerifyFusion.frozen.1
def initialGoal := replay pre original = some before
def betweenGoal := replay mid after = some prepared
def expansionGoal := expanded = lower prepared
def readbackGoal := replay post expanded = some (emitted ++ dead)
def orderedGoal := ordered before known = true ∧ ordered prepared known = true ∧
    ordered (emitted ++ dead) available = true
def erasedGoal := silent roots dead = true
def resultGoal := ∀ (s : State Nat) (t : State Slot), Agree s t → ∀ i, roots.contains i = true →
  run original s i = run emitted t (0,i)

run_cmd do
  for (goal, expected) in [(``commute, ``localGoal), (``swapCorrect, ``swapGoal),
      (``replayCorrect, ``repeatGoal), (``topology, ``topologyGoal), (``Schedule.discard, ``discardGoal),
      (``compose, ``composeGoal), (``wellOrdered, ``orderedGoal),
      (``linked, ``linkedGoal), (``initial, ``initialGoal), (``between, ``betweenGoal),
      (``expansion, ``expansionGoal), (``readback, ``readbackGoal), (``erased, ``erasedGoal),
      (``VerifySchedule.equivalent, ``resultGoal)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let target ← getConstInfoDefn expected
    unless th.type == target.value do throwError "wrong target: {goal}"

set_option maxRecDepth 8192 in
theorem binding : VerifySchedule.frozen = readSchedule := rfl

#print axioms commute
#print axioms swapCorrect
#print axioms replayCorrect
#print axioms topology
#print axioms Schedule.discard
#print axioms compose
#print axioms linked
#print axioms initial
#print axioms between
#print axioms expansion
#print axioms readback
#print axioms wellOrdered
#print axioms erased
#print axioms VerifySchedule.equivalent
#print axioms binding

end AuditSchedule
