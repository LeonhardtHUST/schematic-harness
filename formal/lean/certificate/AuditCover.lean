import VerifyCover
open Lean Lowering Cover VerifyCover

namespace AuditCover

def gateGoal := ∀ op x y a b, represents x a → represents y b →
  represents (force op x y) (operation op a b)
def programGoal := ∀ code p s, models p s → models (propagate code p) (run code s)
def rootsGoal := ∀ p q s t xs ys, models p s → models q t → observed p q xs ys = true →
  xs.map s = ys.map t
def treeGoal := ∀ (width : Nat) (lhs rhs : Program) (tree : Tree) (p : Store),
    verify width lhs rhs tree p = true → ∀ s t, models p s → models p t →
    (∀ i, i < width → s i = t i) → lhs.2.map (run lhs.1 s) = rhs.2.map (run rhs.1 t)
def actualGoal := verify width lhs rhs proofTree (fun _ => none) = true
def behaviorGoal := ∀ (s t : State Nat), (∀ i, i < width → s i = t i) →
  lhs.2.map (run lhs.1 s) = rhs.2.map (run rhs.1 t)

run_cmd do
  for (goal, expected) in [(``gateSound,``gateGoal),(``propagateSound,``programGoal),
      (``observedSound,``rootsGoal),(``sound,``treeGoal),(``checked,``actualGoal),
      (``equivalent,``behaviorGoal)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let target ← getConstInfoDefn expected
    unless th.type == target.value do throwError "wrong target: {goal}"

set_option maxRecDepth 16384 in
theorem binding : frozen = readCover ∧
    (width,lhs,rhs,proofTree) = (frozen.2.1.length,frozen.2.2.2.1,frozen.2.2.2.2.1,
      frozen.2.2.2.2.2) := ⟨rfl,rfl⟩

#print axioms gateSound
#print axioms propagateSound
#print axioms observedSound
#print axioms sound
#print axioms checked
#print axioms equivalent
#print axioms binding
end AuditCover
