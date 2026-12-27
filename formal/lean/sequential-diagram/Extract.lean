import Diagram

open HDL SV
namespace Diagram
open Pins (Pairs)

abbrev Chip := Names × Names × Names × Names × Names
abbrev Pin := String × Bool × String
abbrev Sheet := String × List Pin × List Chip

structure Candidate where
  files : List String
  graph : Machine
  order : Program
  wires : Pairs
  sheet : Sheet

def regPart (p : Chip) := p.1.get? 3 == some "SN74HC74N"
def chipName (p : Chip) := p.1.headD ""

-- Signal pins are read from physical numbers. A forged role table cannot
-- change these numbers. A B unit on the last package can be grounded spare.
def readPart (p : Chip) : Option Pairs := do
  let [_,kind,cls,_,family] := p.1 | none
  guard (kind == "logic_sequential.d_flip_flop" && cls == "independently_powered_ic" && family == "flip_flop")
  let wires ← Pins.pairs p.2.1
  let supply ← Pins.pairs p.2.2.1
  let req := p.2.2.2.1
  let roles ← Pins.pairs p.2.2.2.2
  guard (distinct req && equalSet req ["7","14"] && equalSet supply [("7","GND"),("14","VCC")])
  guard (equalSet roles [("A.CLR","1"),("A.D","2"),("A.CLK","3"),("A.PRE","4"),
    ("A.Q","5"),("A.QN","6"),("B.CLR","13"),("B.D","12"),("B.CLK","11"),
    ("B.PRE","10"),("B.Q","9"),("B.QN","8")])
  guard (equalSet (wires.map Prod.fst) (roles.map Prod.snd))
  return wires

abbrev Channel := Cell × (String × String)

def channel (wires t : Pairs) (clk rst : String) (r : Reg) (d q ck pre clr : String) :
    Option Channel := do
  guard (t.lookup ck == some clk && t.lookup q == wires.lookup r.1)
  let set ← t.lookup pre
  let reset ← t.lookup clr
  guard ((set == rst && reset == "VCC") || (reset == rst && set == "VCC"))
  return (((r.1,r.2.1,set == rst),reset == rst), (r.2.1,← t.lookup d))

def registers (wires : Pairs) (clk rst : String) (chips : List Chip) :
    List Reg → Nat → Option (List Channel × Names)
  | [], _ => some ([],[])
  | a :: rest, i => do
    let p ← chips.find? (fun p => chipName p == "U" ++ toString i)
    let t ← readPart p
    let x ← channel wires t clk rst a "2" "5" "3" "4" "1"
    let idle := [← t.lookup "6",← t.lookup "8"]
    match rest with
    | [] =>
      guard (t.lookup "10" == some "VCC" && t.lookup "13" == some "VCC" &&
        t.lookup "11" == some "GND" && t.lookup "12" == some "GND")
      return ([x],(← t.lookup "9") :: idle)
    | b :: rs =>
      let y ← channel wires t clk rst b "12" "9" "11" "10" "13"
      let (cells,spares) ← registers wires clk rst chips rs (i+1)
      return (x :: y :: cells, idle ++ spares)

def gatePart (p : Chip) := Pins.part "GND" "VCC" p.1 p.2.1 p.2.2.1 p.2.2.2.1 p.2.2.2.2

-- Wire names are a proposed correspondence, not a circuit. Read the actual
-- operations, D pins and port connections and check every argument in order.
def driver (wires sinks : Pairs) (gates : List Pins.Gate) (e : Net) : Option Net := do
  let (id,t) := e
  match t with
  | .bit v =>
    guard (wires.lookup id == some (if v then "VCC" else "GND"))
    return (id,.bit v)
  | .ref a =>
    let n ← sinks.lookup id
    guard (wires.lookup a == some n)
    return (id,.ref a)
  | _ =>
    let name ← wires.lookup id
    let g ← gates.find? (fun g => g.net == name)
    match t,g.args with
    | .inv (.ref a),[x] =>
      guard (wires.lookup a == some x && g.op == "not")
      return (id,.inv (.ref a))
    | .bin _ (.ref a) (.ref b),[x,y] =>
      guard (wires.lookup a == some x && wires.lookup b == some y)
      return (id,.bin (gateOp g.op) (.ref a) (.ref b))
    | _,_ => none

def constant (t : Term) := match t with | .bit _ => true | _ => false

def extract (b : Candidate) : Option Board := do
  let (m,g) := b.graph
  let (moduleName,ports,chips) := b.sheet
  let (clk,_,rst,_,_) := m.1
  let rs := m.2.1
  let w := b.wires
  guard (moduleName == g.1 && distinct (chips.map chipName))
  let bank := chips.filter regPart
  guard (!rs.isEmpty && bank.length == (rs.length+1)/2)
  let (cells,idle) ← registers w clk rst bank rs 1
  let gateRows ← (chips.filter (fun p => !regPart p)).mapM gatePart
  let gates := List.join gateRows
  let public := (ports.filter (fun p => !p.2.1))
  let ext := public.map Prod.fst
  let ys := (ports.filter (fun p => p.2.1)).map (fun p => (p.1,p.2.2))
  let ds := cells.map Prod.snd
  let qs := rs.map Prod.fst
  let ins := inputs g
  guard (all (fun p => p.1 == p.2.2) public && distinct (ports.map Prod.fst) &&
    ports.map Prod.fst == m.2.2.2.2.2 && has clk ext && has rst ext &&
    distinct (qs ++ ext) && equalSet (ins ++ [clk,rst]) (qs ++ ext) &&
    all (fun i => has i qs || w.lookup i == some i) ins &&
    distinct ((ds ++ ys).map Prod.fst) && equalSet ((ds ++ ys).map Prod.fst) (outputs g))
  guard (distinct (w.map Prod.fst) && equalSet (w.map Prod.fst) (ins ++ g.2.2.1))
  let constants := ((equations g).filter (fun n => constant n.2)).map Prod.fst
  let signals := (w.filter (fun p => !has p.1 constants)).map Prod.snd
  let drivers := signals ++ ["GND","VCC",clk,rst]
  let spares := gates.filter (fun gate => !has gate.net signals)
  let destinations ← (g.2.2.1.filter (fun i => !has i constants)).mapM w.lookup
  guard (distinct (drivers ++ idle ++ spares.map Pins.Gate.net) &&
    distinct (gates.map Pins.Gate.net) &&
    equalSet destinations ((gates.filter (fun gate => has gate.net signals)).map Pins.Gate.net) &&
    all (fun gate => all (· == "GND") gate.args) spares)
  let program ← b.order.mapM (driver w (ds ++ ys) gates)
  return (program,cells.map Prod.fst,ys.map Prod.fst)

def Checked (b : Candidate) :=
  control b.graph.1 ∧ certified b.graph.2 b.order = true ∧ covers b.graph.1 b.graph.2 = true ∧
  extract b = some (expected b.graph.1 b.order)

def Verified (b : Candidate) :=
  control b.graph.1 ∧ certified b.graph.2 b.order = true ∧ covers b.graph.1 b.graph.2 = true ∧
  ∃ board, extract b = some board ∧ board.1 = b.order ∧
    ∀ q es, Sequential.trace (physical board) q es =
      Sequential.trace (step b.graph.1 b.order) q es

theorem verified (b : Candidate) (h : Checked b) : Verified b :=
  ⟨h.1,h.2.1,h.2.2.1,expected _ _,h.2.2.2,rfl,traces _ _ h.1⟩
end Diagram
