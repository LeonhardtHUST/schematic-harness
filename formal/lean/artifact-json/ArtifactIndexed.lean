import ArtifactChunks
import ReadDiagram
import ConeSchedule
import ConeLookup
open Pins (Pairs)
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
  apply Scaled.readyEq
  artifactEq

def targets := (frozen.sheet.2.1.filter (fun p => p.2.1)).map (fun p => (p.1,p.2.2))

-- Insert from the right. A collision still checks the complete gate name,
-- and a repeated name keeps the first gate in the original list.
def gateIndex : List Pins.Gate → Scaled.Tree Pins.Gate
  | [] => Scaled.empty 8
  | g::gs => Scaled.insert g (Scaled.code g.net) (gateIndex gs)

def search (name : String) : Nat → Scaled.Tree Pins.Gate → Option Pins.Gate
  | _, .leaf gs => gs.find? (fun g => g.net == name)
  | k, .fork l r =>
    if k % 2 = 0 then search name (k/2) l else search name (k/2) r

theorem gateEmpty (name : String) (k depth : Nat) :
    search name k (Scaled.empty depth) = none := by
  induction depth generalizing k with
  | zero => rfl
  | succ _ ih =>
    rw [Scaled.empty,search]
    by_cases e : k % 2 = 0
    · rw [if_pos e, ih]
    · rw [if_neg e, ih]

theorem gateInsert (name : String) (g : Pins.Gate) (i j : Nat) (t : Scaled.Tree Pins.Gate)
    (ok : g.net = name → j = i) :
    search name i (Scaled.insert g j t) =
      if g.net == name then some g else search name i t := by
  induction t generalizing i j with
  | leaf gs =>
    rw [Scaled.insert,search,search,List.find?]
    cases g.net == name <;> rfl
  | fork l r hl hr =>
    rw [Scaled.insert]
    by_cases e : j % 2 = 0 <;> by_cases f : i % 2 = 0
    · rw [if_pos e,search,search,if_pos f,if_pos f]
      exact hl _ _ (fun h => congrArg (· / 2) (ok h))
    · rw [if_pos e,search,search,if_neg f,if_neg f,if_neg]
      intro h; exact f (ok ((beq_iff_eq _ _).mp h) ▸ e)
    · rw [if_neg e,search,search,if_pos f,if_pos f,if_neg]
      intro h; exact e (ok ((beq_iff_eq _ _).mp h) ▸ f)
    · rw [if_neg e,search,search,if_neg f,if_neg f]
      exact hr _ _ (fun h => congrArg (· / 2) (ok h))

def findGate (gs : List Pins.Gate) (name : String) :=
  search name (Scaled.code name) (gateIndex gs)

theorem findGateEq (gs : List Pins.Gate) (name : String) :
    findGate gs name = gs.find? (fun g => g.net == name) := by
  induction gs with
  | nil => exact gateEmpty name _ _
  | cons g gs ih =>
    rw [findGate,gateIndex,gateInsert _ _ _ _ _ (congrArg Scaled.code),List.find?,← ih]
    cases g.net == name <;> rfl

def fastDriver (wires sinks : Pairs) (gates : List Pins.Gate) (e : Net) : Option Net := do
  let (id,t) := e
  match t with
  | .bit v =>
    guard (ConeLookup.get wires id == some (if v then "VCC" else "GND"))
    return (id,.bit v)
  | .ref a =>
    let n ← ConeLookup.get sinks id
    guard (ConeLookup.get wires a == some n)
    return (id,.ref a)
  | _ =>
    let name ← ConeLookup.get wires id
    let g ← findGate gates name
    match t,g.args with
    | .inv (.ref a),[x] =>
      guard (ConeLookup.get wires a == some x && g.op == "not")
      return (id,.inv (.ref a))
    | .bin _ (.ref a) (.ref b),[x,y] =>
      guard (ConeLookup.get wires a == some x && ConeLookup.get wires b == some y)
      return (id,.bin (gateOp g.op) (.ref a) (.ref b))
    | _,_ => none

-- Rewrite the continuations pointwise to keep the proof free of funext.
theorem bindEq {α β : Type} {x y : Option α} {f g : α → Option β}
    (e : x = y) (h : ∀ i, f i = g i) : (x >>= f) = (y >>= g) := by
  cases e
  cases x with
  | none => rfl
  | some a => exact h a

theorem sameDriver (wires sinks : Pairs) (gates : List Pins.Gate) (e : Net) :
    fastDriver wires sinks gates e = Diagram.driver wires sinks gates e := by
  obtain ⟨id,t⟩ := e
  cases t <;> dsimp only [fastDriver,Diagram.driver]
  case bit => rw [ConeLookup.getEq]
  case ref =>
    apply bindEq (ConeLookup.getEq _ _)
    intro
    rw [ConeLookup.getEq]
  all_goals
    apply bindEq (ConeLookup.getEq _ _)
    intro
    apply bindEq (findGateEq _ _)
    intro g
  case mux => rfl
  case inv a n =>
    cases a <;> try rfl
    cases hm : g.args with
    | nil => rfl
    | cons x rest =>
      cases rest with
      | nil => dsimp only; rw [ConeLookup.getEq]
      | cons => rfl
  case bin _ a b n =>
    cases a <;> try rfl
    cases b <;> try rfl
    cases hm : g.args with
    | nil => rfl
    | cons x rest =>
      cases rest with
      | nil => rfl
      | cons y tail =>
        cases tail with
        | nil => dsimp only; rw [ConeLookup.getEq,ConeLookup.getEq]
        | cons => rfl

theorem implementation :
    frozen.order.mapM (driver frozen.wires (hints.1.1.map Prod.snd ++ targets) hints.2.1.join) =
      some frozen.order := by
  rw [← ConeLookup.mapEq (sameDriver _ _ _)]
  artifactEq
end DiagramProof
