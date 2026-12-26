import VerifyFusion

open Lean Lowering Fusion VerifyFusion

namespace AuditFusion

def stepGoal := ∀ (d k x y : Nat) (s : State Nat),
  ExceptWire d (step (step s (3,d,x,y)) (2,k,d,k)) (step s (4,k,x,y))

def suffixGoal := ∀ (d : Nat) (gs : List (Gate Nat)) (s t : State Nat),
  ExceptWire d s t → unused d gs = true → ExceptWire d (run gs s) (run gs t)

def ruleGoal := ∀ (outputs : List Nat) (bs : List Block) (s : State Nat),
  safe outputs bs = true → ∀ i, outputs.contains i = true →
  run (source bs) s i = run (target bs) s i

def fanoutGoal := safe roots blocks = true
def matchGoal := source blocks = before ∧ target blocks = after ∧ witness blocks = pairs
def behaviorGoal := ∀ (s : State Nat) (i : Nat), roots.contains i = true →
  run before s i = run after s i

run_cmd do
  for (goal, expected) in [(``localStep, ``stepGoal), (``noPropagation, ``suffixGoal),
      (``preserves, ``ruleGoal), (``admissible, ``fanoutGoal), (``matchesRule, ``matchGoal),
      (``equivalent, ``behaviorGoal)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let target ← getConstInfoDefn expected
    unless th.type == target.value do throwError "wrong target: {goal}"

set_option maxRecDepth 8192 in
theorem binding : frozen = readFusion := rfl

#print axioms localStep
#print axioms noPropagation
#print axioms preserves
#print axioms admissible
#print axioms matchesRule
#print axioms equivalent
#print axioms binding

end AuditFusion
