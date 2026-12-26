import GateDecoder
import Cover

open Lean Lowering Cover
namespace VerifyCover

abbrev Data := List String × List String × Program × Program × Tree

private def strings (j : Json) (key : String) : Except String (List String) := do
  let mut names := []
  for x in (← (← j.getObjVal? key).getArr?) do
    let name ← x.getStr?
    if name.isEmpty || names.contains name then throw "duplicate name"
    names := name :: names
  return names.reverse

private def program (graph : Json) (inputs outputs : List String) (order : Array Json) :
    Except String Program := do
  unless (← graph.getObjVal? "ir_version") == .str "logic-ir/1.0" do throw "unexpected graph"
  let ports ← (← graph.getObjVal? "ports").getArr?
  let _ ← Check.namesOf ports "name"
  let mut ins := []
  let mut drivers : List (String × String) := []
  for port in ports do
    let name ← (← port.getObjVal? "name").getStr?
    unless (← port.getObjVal? "width") == toJson 1 do throw "expected scalar"
    match ← (← port.getObjVal? "direction").getStr? with
    | "input" => ins := name :: ins
    | "output" => drivers := (name, ← (← port.getObjVal? "source").getStr?) :: drivers
    | _ => throw "invalid port"
  unless ins.length == inputs.length && drivers.length == outputs.length &&
      inputs.all ins.contains do throw "mismatched ports"
  let nodes ← (← graph.getObjVal? "nodes").getArr?
  unless order.size == nodes.size do throw "partial order"
  let mut sorted := #[]
  for i in order do
    let some g := nodes[← i.getNat?]? | throw "invalid gate index"
    sorted := sorted.push g
  -- Equal size plus unique IDs ensures every instruction appears exactly once.
  let all := inputs ++ (← Check.namesOf sorted "id")
  let code ← Check.gates sorted inputs outputs (Check.lookup all)
  let mut roots := []
  for name in outputs do
    let some (_,src) := drivers.find? (fun p => p.1 == name) | throw "unmatched output"
    roots := (← Check.lookup all src) :: roots
  return (code,roots.reverse)

private def tree : Nat → List Nat → Except String (Tree × List Nat)
  | 0, _ => .error "tree too deep"
  | _+1, [] => .error "missing branch"
  | _+1, 0 :: rest => .ok (.leaf,rest)
  | fuel+1, (n+1) :: rest => do
    let (lo,tail) ← tree fuel rest
    let (hi,tail) ← tree fuel tail
    return (.split n lo hi,tail)

def decode (a b c : String) : Except String Data := do
  let proof ← Json.parse c
  unless (← proof.getObjVal? "format") == .str "logic-cover/1.0" do throw "invalid format"
  let inputs ← strings proof "inputs"
  let outputs ← strings proof "outputs"
  if inputs.length > 64 || outputs.isEmpty then throw "invalid interface"
  let lhs ← program (← Json.parse a) inputs outputs (← (← proof.getObjVal? "left").getArr?)
  let rhs ← program (← Json.parse b) inputs outputs (← (← proof.getObjVal? "right").getArr?)
  let raw ← (← proof.getObjVal? "tree").getArr?
  let (witness,extra) ← tree (inputs.length+1) (← raw.toList.mapM Json.getNat?)
  unless extra.isEmpty do throw "extra branches"
  return (inputs,outputs,lhs,rhs,witness)

private def treeExpr : Tree → Expr
  | .leaf => mkConst ``Tree.leaf
  | .split i a b => mkApp3 (mkConst ``Tree.split) (toExpr i) (treeExpr a) (treeExpr b)

instance : ToExpr Tree where
  toExpr := treeExpr
  toTypeExpr := mkConst ``Tree

elab "readCover" : term => do
  let a ← IO.FS.readFile "left.logic.json"
  let b ← IO.FS.readFile "right.logic.json"
  let c ← IO.FS.readFile "certificate.json"
  match decode a b c with
  | .ok d => return toExpr ((a,b,c),d)
  | .error err => throwError "certificate: {err}"

def frozen : (String × String × String) × Data := readCover
def width := frozen.2.1.length
def lhs := frozen.2.2.2.1
def rhs := frozen.2.2.2.2.1
def proofTree := frozen.2.2.2.2.2

set_option maxRecDepth 16384 in
set_option maxHeartbeats 10000000 in
theorem checked : verify width lhs rhs proofTree (fun _ => none) = true := by decide

theorem equivalent (s t : State Nat) (inputs : ∀ i, i < width → s i = t i) :
    lhs.2.map (run lhs.1 s) = rhs.2.map (run rhs.1 t) :=
  sound width lhs rhs proofTree (fun _ => none) checked s t (fun _ => rfl) (fun _ => rfl) inputs

end VerifyCover
