import GateDecoder

open Lean Lowering
namespace Nested

-- Names, rather than array order or generator-assigned addresses, fix the I/O.
-- The package extractor and HDL reader place inputs in different orders.
def inputs := ["A_0","A_1","A_2","A_3","B_0","B_1","B_2","B_3"]
def outputs := ["Y_3","Y_2","Y_1","Y_0"]
abbrev Program := List (Gate Nat) × List Nat × List Nat

def program (src : Json) : Except String Program := do
  unless (← src.getObjVal? "module") == .str "nested" do throw "wrong module"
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

abbrev Chain := Program × Program × Program × Program

def decode (text : String) : Except String Chain := do
  let data ← Json.parse text
  let read := fun key => do program (← data.getObjVal? key)
  return (← read "expanded", ← read "packaged", ← read "assigned", ← read "structural")

elab "readNested" : term => do
  let text ← IO.FS.readFile "chain.json"
  match decode text with
  | .ok chain => return toExpr (text, chain)
  | .error e => throwError "hierarchy: {e}"

def frozen : String × Chain := readNested
def expanded := frozen.2.1
def packaged := frozen.2.2.1
def assigned := frozen.2.2.2.1
def structural := frozen.2.2.2.2

-- The decoder checks every wire reference. Non-input slots may start with
-- arbitrary values. No proof relies on a zero initial register file.
def observe (p : Program) (a b init : State Nat) :=
  let values := [a 0, a 1, a 2, a 3, b 0, b 1, b 2, b 3]
  let state := fun i => ((p.2.1.get? i).bind values.get?).getD (init i)
  p.2.2.map (run p.1 state)

def bank (pairs : List (Bool × Bool)) :=
  pairs.map (fun p => Bool.xor p.1 p.2 && p.1)

def mask (pairs : List (Bool × Bool)) :=
  pairs.map (fun p => p.1 && !p.2)

theorem lane (x m : Bool) : (Bool.xor x m && x) = (x && !m) := by
  cases x <;> cases m <;> rfl

theorem bankCorrect (pairs : List (Bool × Bool)) : bank pairs = mask pairs := by
  induction pairs with
  | nil => rfl
  | cons p ps ih =>
    change (Bool.xor p.1 p.2 && p.1) :: bank ps = (p.1 && !p.2) :: mask ps
    rw [lane, ih]

-- The fixture declares A[3:0], B[0:3], Y[3:0]. Reduce each decoded graph
-- independently against the same four ordered pairs.
def aligned (a b : State Nat) := [(a 3,b 0),(a 2,b 1),(a 1,b 2),(a 0,b 3)]

set_option maxRecDepth 8192
set_option maxHeartbeats 4000000

theorem expandedCorrect (a b init : State Nat) :
    observe expanded a b init = [a 3 && !b 0, a 2 && !b 1, a 1 && !b 2, a 0 && !b 3] :=
  bankCorrect (aligned a b)

theorem packagedCorrect (a b init : State Nat) :
    observe packaged a b init = [a 3 && !b 0, a 2 && !b 1, a 1 && !b 2, a 0 && !b 3] :=
  bankCorrect (aligned a b)

theorem assignedCorrect (a b init : State Nat) :
    observe assigned a b init = [a 3 && !b 0, a 2 && !b 1, a 1 && !b 2, a 0 && !b 3] :=
  bankCorrect (aligned a b)

theorem structuralCorrect (a b init : State Nat) :
    observe structural a b init = [a 3 && !b 0, a 2 && !b 1, a 1 && !b 2, a 0 && !b 3] :=
  bankCorrect (aligned a b)

end Nested
