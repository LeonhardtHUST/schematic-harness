import ReadDiagram
import ConeIndex
open Diagram HDL SV Lean
namespace DiagramProof
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def frozen : Candidate := readDiagramFiles

-- Keep the kernel conversion cache local to each subgoal. The generated
-- declaration is checked independently, then referenced in the main proof.
elab "kernelEq" : tactic => do
  let goal ← Elab.Tactic.getMainGoal
  let t ← instantiateMVars (← goal.getType)
  let_expr Eq a _ rhs := t | throwError "expected equation"
  let value := mkApp2 (mkConst ``Eq.refl [.succ .zero]) a rhs
  let name ← Meta.mkAuxLemma [] t value
  goal.assign (mkConst name)
  Elab.Tactic.replaceMainGoal []

theorem through {α β : Type} {x : Option α} {k : α → Option β} {t : Option β}
    (w : α) (h : x = some w) (next : k w = t) : (x >>= k) = t := by
  rw [h]
  exact next

instance : ToExpr Pins.Gate where
  toTypeExpr := mkConst ``Pins.Gate
  toExpr x := mkApp4 (mkConst ``Pins.Gate.mk) (toExpr x.id) (toExpr x.op) (toExpr x.args) (toExpr x.net)

-- These witnesses shorten reduction. Each is checked by the corresponding
-- equality in schematic before the next bind can use it.
abbrev Split := (List Channel × Names) × List (List Pins.Gate) × Names

def decompose (b : Candidate) : Option Split := do
  let (m,g) := b.graph
  let chips := b.sheet.2.2
  let (clk,_,rst,_,_) := m.1
  let bank := chips.filter regPart
  let cells ← registers b.wires clk rst bank m.2.1 1
  let gateRows ← (chips.filter (fun p => !regPart p)).mapM gatePart
  let constants := ((equations g).filter (fun n => constant n.2)).map Prod.fst
  let destinations ← (g.2.2.1.filter (fun i => !has i constants)).mapM b.wires.lookup
  return (cells,gateRows,destinations)

elab "readSplit" : term => do
  let source ← IO.FS.readFile "sequential.json"
  let diagram ← IO.FS.readFile "diagram.json"
  let hints ← IO.FS.readFile "hints.json"
  let .ok c := load source diagram hints | throwError "Invalid input"
  let some h := decompose c | throwError "Invalid physical table"
  return toExpr h

def hints : Split := readSplit

theorem orderOK : certified frozen.graph.2 frozen.order = true := by
  rw [← Scaled.scheduling]
  kernelEq

theorem schematic : Diagram.extract frozen = some (expected frozen.graph.1 frozen.order) := by
  unfold Diagram.extract
  apply through ()
  · kernelEq
  apply through ()
  · kernelEq
  apply through hints.1
  · kernelEq
  apply through hints.2.1
  · kernelEq
  apply through ()
  · kernelEq
  apply through ()
  · rw [← Scaled.dedup,← Scaled.sets Scaled.code]
    kernelEq
  apply through hints.2.2
  · kernelEq
  apply through ()
  · rw [← Scaled.dedup,← Scaled.dedup,← Scaled.sets Scaled.code]
    kernelEq
  apply through frozen.order
  · kernelEq
  rfl

theorem controls : Diagram.control frozen.graph.1 := ⟨rfl,rfl,rfl⟩
theorem coversOK : covers frozen.graph.1 frozen.graph.2 = true := rfl
theorem evidence : Diagram.Checked frozen := ⟨controls,orderOK,coversOK,schematic⟩
theorem correct : Diagram.Verified frozen := Diagram.verified _ evidence
end DiagramProof
