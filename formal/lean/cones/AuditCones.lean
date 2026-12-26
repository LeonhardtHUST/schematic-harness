import Refinement

open Lean Cones Lowering Sequential Wide

namespace AuditCones

def expectedPrune :=
  ∀ (gs : Code) (out : Wires) (s t : State Nat),
    agree (prune gs out).1 s t → agree out (run gs s) (run (prune gs out).2 t)

def expectedRows :=
  ∀ (test : State Nat → Bool) (vars : Wires) (s t : State Nat),
    allRows test vars s = true →
    ∃ u, test u = true ∧ ∀ i, (i ∈ vars ∨ s i = t i) → u i = t i

def expectedPair :=
  ∀ (n : Nat) (a b : Code) (x y : Nat), checkPair n a b x y = true →
    ∀ (s t : State Nat), (∀ i, i < n → s i = t i) → run a s x = run b t y

def expectedAssemble :=
  ∀ (n : Nat) (a b : Code) (xs ys : Wires), Cones.check n a b xs ys = true →
    ∀ (s t : State Nat), (∀ i, i < n → s i = t i) →
    xs.map (run a s) = ys.map (run b t)

def expectedDimensions :=
  (src.2.1.length,src.2.2.length,dst.2.1.length,dst.2.2.length) = (16,16,16,16)
def expectedD := Cones.check 25 src.1 dst.1 src.2.1 dst.2.1 = true
def expectedY := Cones.check 25 src.1 dst.1 src.2.2 dst.2.2 = true
def expectedEquivalent :=
  ∀ (s t : State Nat), (∀ i, i < 25 → s i = t i) →
    drivers src s = drivers dst t ∧ outputs src s = outputs dst t
def expectedStep := ∀ (q : Q) (e : Event), impl src q e = impl dst q e
def expectedTraces := ∀ (q : Q) (events : List Event), trace (impl src) q events = trace (impl dst) q events

run_cmd do
  for (goal, expected) in [(``pruneSound,``expectedPrune), (``rowsSound,``expectedRows),
      (``pairSound,``expectedPair), (``assemble,``expectedAssemble),
      (``dimensions,``expectedDimensions), (``allDrivers,``expectedD), (``allOutputs,``expectedY),
      (``equivalent,``expectedEquivalent), (``stepEq,``expectedStep), (``traces,``expectedTraces)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let target ← getConstInfoDefn expected
    unless th.type == target.value do throwError "wrong target: {goal}"

set_option maxRecDepth 32768
theorem binding : frozen = readWide := rfl

#print axioms pruneSound
#print axioms rowsSound
#print axioms pairSound
#print axioms assemble
#print axioms dimensions
#print axioms allDrivers
#print axioms allOutputs
#print axioms equivalent
#print axioms stepEq
#print axioms traces
#print axioms binding
end AuditCones
