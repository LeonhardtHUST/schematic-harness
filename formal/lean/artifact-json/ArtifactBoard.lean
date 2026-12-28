import ArtifactChunks
import ReadDiagram
import ConeIndex
open Diagram HDL SV Lean
namespace DiagramProof
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def frozen : Candidate := readDiagramFiles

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
  artifactEq

end DiagramProof
