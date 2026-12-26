import GateDecoder

open Lean Lowering
namespace Stripes

-- Each tuple is (genvar, X bit of A, E bit of B, Z bit of Y).
-- k increases from zero, A and Y start at W and finish at one.
abbrev Connection := Nat × Nat × Nat × Nat

def unroll : Nat → Nat → List Connection
  | 0, _ => []
  | n+1, k => (k, n+1, k, n+1) :: unroll n (k+1)

theorem count (n k : Nat) : (unroll n k).length = n := by
  induction n generalizing k with
  | zero => rfl
  | succ n ih => exact congrArg Nat.succ (ih (k+1))

theorem connection (n k i : Nat) (h : i < n) :
    (unroll n k).get? i = some (k+i, n-i, k+i, n-i) := by
  induction n generalizing k i with
  | zero => exact False.elim (Nat.not_lt_zero i h)
  | succ n ih =>
    cases i with
    | zero => rfl
    | succ i =>
      rw [unroll, List.get?_cons_succ, ih _ _ (Nat.lt_of_succ_lt_succ h)]
      rw [Nat.succ_add, Nat.succ_sub_succ_eq_sub]
      rfl

-- Check the gate encoding against a separate bitwise specification.
theorem stripe (x e : Bool) : nand (!x) e = (x || !e) := by
  cases x <;> cases e <;> rfl

def bank (wires : List Connection) (a b : State Nat) :=
  wires.map (fun (_,x,e,_) => nand (!(a x)) (b e))

def spec (wires : List Connection) (a b : State Nat) :=
  wires.map (fun (_,x,e,_) => a x || !(b e))

theorem bankCorrect (wires : List Connection) (a b : State Nat) :
    bank wires a b = spec wires a b := by
  induction wires with
  | nil => rfl
  | cons p ps ih =>
    obtain ⟨i,x,e,_⟩ := p
    change nand (!(a x)) (b e) :: bank ps a b = (a x || !(b e)) :: spec ps a b
    rw [stripe, ih]

-- Decode the actual port metadata, independently of the emitted gates.
def selection (ports : Json) (pin signal : String) : Except String Nat := do
  let conn ← ports.getObjVal? pin
  unless (← conn.getObjVal? "signal") == .str signal do throw "misnamed bus"
  let [bit] := (← (← conn.getObjVal? "selection").getArr?).toList | throw "expected bit"
  bit.getNat?

def connections (files : Json) : Except String (List Connection) := do
  let read := fun name => do Json.parse (← (← files.getObjVal? name).getStr?)
  let blocks ← (← read "generate.json").getArr?
  let instances ← (← read "instances.json").getArr?
  let top :: children := instances.toList | throw "missing top"
  unless (← top.getObjVal? "path") == .str "stripes" &&
         (← (← top.getObjVal? "parameters").getObjVal? "W") == toJson 3 &&
         blocks.size == children.length do throw "wrong hierarchy"
  let mut table := []
  for block in blocks, child in children do
    let i ← (← block.getObjVal? "index").getNat?
    let name := s!"stripes.lanes[{i}]"
    unless (← block.getObjVal? "path") == .str name &&
           (← block.getObjVal? "counter") == .str "i" &&
           (← block.getObjVal? "ordinal") == toJson table.length &&
           (← block.getObjVal? "first") == toJson 0 &&
           (← block.getObjVal? "limit") == toJson 3 &&
           (← block.getObjVal? "step") == toJson 1 &&
           (← block.getObjVal? "inclusive") == .bool false &&
           (← child.getObjVal? "path") == .str (name ++ ".u") &&
           (← child.getObjVal? "module") == .str "stripe" do throw "wrong loop instance"
    let ports ← child.getObjVal? "connections"
    table := table ++ [(i, ← selection ports "X" "A", ← selection ports "E" "B", ← selection ports "Z" "Y")]
  return table

abbrev Program := List (Gate Nat) × List Nat × List Nat

def program (src : Json) : Except String Program := do
  let inputs := ["A_1","A_2","A_3","B_0","B_1","B_2"]
  let outputs := ["Y_3","Y_2","Y_1"]
  unless (← src.getObjVal? "module") == .str "stripes" do throw "wrong module"
  let graph ← Check.decodeSource src
  unless graph.inputs.length == inputs.length && graph.outputs.length == outputs.length do
    throw "wrong port count"
  let bindings ← graph.inputs.mapM (Check.lookup inputs)
  let mut roots := []
  for name in outputs do
    let i ← Check.lookup graph.outputs name
    let some r := graph.roots.get? i | throw "missing driver"
    roots := roots ++ [r]
  return (graph.code, bindings, roots)

abbrev Chain := List Connection × Program × Program × Program × Program × Program × Program × Program

def decode (text : String) : Except String Chain := do
  let data ← Json.parse text
  let table ← connections (← data.getObjVal? "files")
  let read := fun key => do program (← data.getObjVal? key)
  return (table, ← read "expanded", ← read "packaged", ← read "assigned",
    ← read "structural", ← read "gates", ← read "gateAssign", ← read "gateStructural")

elab "readStripes" : term => do
  let text ← IO.FS.readFile "chain.json"
  match decode text with
  | .ok chain => return toExpr (text, chain)
  | .error e => throwError "generate: {e}"

def frozen : String × Chain := readStripes
def actual := frozen.2.1
def expanded := frozen.2.2.1
def packaged := frozen.2.2.2.1
def assigned := frozen.2.2.2.2.1
def structural := frozen.2.2.2.2.2.1
def gates := frozen.2.2.2.2.2.2.1
def gateAssign := frozen.2.2.2.2.2.2.2.1
def gateStructural := frozen.2.2.2.2.2.2.2.2

def observe (p : Program) (a b init : State Nat) :=
  let values := [a 1, a 2, a 3, b 0, b 1, b 2]
  let state := fun i => ((p.2.1.get? i).bind values.get?).getD (init i)
  p.2.2.map (run p.1 state)

set_option maxRecDepth 8192
set_option maxHeartbeats 4000000

theorem actualConnections : actual = unroll 3 0 := rfl

theorem actualCount : actual.length = 3 := by
  rw [actualConnections, count]

theorem actualAt (i : Nat) (h : i < 3) : actual.get? i = some (i, 3-i, i, 3-i) := by
  rw [actualConnections, connection _ _ _ h, Nat.zero_add]

theorem expandedCorrect (a b init : State Nat) :
    observe expanded a b init = [a 3 || !(b 0), a 2 || !(b 1), a 1 || !(b 2)] :=
  bankCorrect (unroll 3 0) a b

theorem packagedCorrect (a b init : State Nat) :
    observe packaged a b init = [a 3 || !(b 0), a 2 || !(b 1), a 1 || !(b 2)] :=
  bankCorrect (unroll 3 0) a b

theorem assignedCorrect (a b init : State Nat) :
    observe assigned a b init = [a 3 || !(b 0), a 2 || !(b 1), a 1 || !(b 2)] :=
  bankCorrect (unroll 3 0) a b

theorem structuralCorrect (a b init : State Nat) :
    observe structural a b init = [a 3 || !(b 0), a 2 || !(b 1), a 1 || !(b 2)] :=
  bankCorrect (unroll 3 0) a b

theorem gatesCorrect (a b init : State Nat) :
    observe gates a b init = [a 3 || !(b 0), a 2 || !(b 1), a 1 || !(b 2)] :=
  bankCorrect (unroll 3 0) a b

theorem gateAssignCorrect (a b init : State Nat) :
    observe gateAssign a b init = [a 3 || !(b 0), a 2 || !(b 1), a 1 || !(b 2)] :=
  bankCorrect (unroll 3 0) a b

theorem gateStructuralCorrect (a b init : State Nat) :
    observe gateStructural a b init = [a 3 || !(b 0), a 2 || !(b 1), a 1 || !(b 2)] :=
  bankCorrect (unroll 3 0) a b

end Stripes
