import Witness
import ReadTemporal
open Lean
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- Bypass both Lean.Json and JS preflight for malformed inputs.
elab "rawWitness" : term => do
  return toExpr (← IO.FS.readFile "elaboration.json")
elab "rawLogic" : term => do
  return toExpr (← IO.FS.readFile "logic.json")

theorem rejectsWitness : Witness.decode rawWitness = none := by temporalEq
theorem rejectsGraph : Witness.graph rawLogic = none := by temporalEq
#print axioms rejectsWitness
#print axioms rejectsGraph
