import Extraction
import Readback

open Lean

-- Check the declared statements before unfolding any candidate. Definitional
-- equality alone could accept a goal about the specification on both sides.
namespace Audit

def behavior := ∀ (a b cin : Bool), simulate candidate a b cin = some (spec a b cin)
def idle := candidate.1.drop 9 = [(0,0), (0,0), (0,0)]
def extraction := extracted = candidate
def intermediate := ∀ (a b cin : Bool), simulate extracted a b cin = some (spec a b cin)
def equivalence := ∀ (a b cin : Bool), execute readback a b cin = simulate candidate a b cin
def result := ∀ (a b cin : Bool), execute readback a b cin = some (spec a b cin)

def parser := ∀ (p : Program) (a b cin : Bool),
    (Circuit.parse p).map (Circuit.interpret a b cin) = execute p a b cin
def parsed := ∀ (a b cin : Bool),
    (Circuit.parse readback).map (Circuit.interpret a b cin) = some (spec a b cin)

run_cmd do
  for (goal, expected) in [(``parseCorrect, ``parser), (``parsedSpec, ``parsed),
                           (``fullAdder, ``behavior), (``unusedGrounded, ``idle),
                           (``extractionExact, ``extraction), (``logicSpec, ``intermediate),
                           (``equivalent, ``equivalence), (``readbackSpec, ``result)] do
    let .thmInfo actual ← getConstInfo goal | throwError "expected theorem {goal}"
    let target ← getConstInfoDefn expected
    unless actual.type == target.value do throwError "wrong target: {goal}"

-- Re-read the staged bytes when auditing the imported objects.
theorem artifacts : candidate = readAdder ∧ extracted = readLogic ∧ readback = readNetlist :=
  ⟨rfl, rfl, rfl⟩

elab "readRebuilt" : term => do
  let source ← IO.FS.readFile "rebuilt.json"
  match decode source with
  | .ok graph => return toExpr graph
  | .error msg => throwError "rebuilt schematic decode: {msg}"

def rebuilt : Graph := readRebuilt

-- This fixture also preserves gate order and source slots after renaming nets.
theorem rebuiltExact : rebuilt = candidate := by decide

theorem roundtripSpec (a b cin : Bool) :
    simulate rebuilt a b cin = some (spec a b cin) := by
  rw [rebuiltExact]
  exact fullAdder a b cin

theorem emitted (a b cin : Bool) :
    execute readback a b cin = simulate extracted a b cin := by
  rw [extractionExact]
  exact equivalent a b cin

#print axioms parseCorrect
#print axioms fullAdder
#print axioms unusedGrounded
#print axioms extractionExact
#print axioms logicSpec
#print axioms parsedSpec
#print axioms equivalent
#print axioms readbackSpec
#print axioms artifacts
#print axioms emitted
#print axioms rebuiltExact
#print axioms roundtripSpec

end Audit
