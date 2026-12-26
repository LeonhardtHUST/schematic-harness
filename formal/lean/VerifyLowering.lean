import Lean
import Lowering

open Lean Lowering

namespace Check

-- This reader only accepts a topologically ordered witness package. The JS
-- validator independently checks both graphs before serializing them.
def namesOf (entries : Array Json) (field : String) : Except String (List String) := do
  let mut names := []
  for entry in entries do
    let name ← (← entry.getObjVal? field).getStr?
    if name.isEmpty || names.contains name then throw "duplicate or empty name"
    names := names ++ [name]
  return names

def lookup (names : List String) (name : String) : Except String Nat := do
  unless names.contains name do throw s!"unknown wire {name}"
  return (names.takeWhile (fun s => s != name)).length

def opcodes := ["zero","one","not","and","nand","or","nor","xor"]

def gates (nodes : Array Json) (inputs outputs : List String)
    (resolve : String → Except String α) : Except String (List (Gate α)) := do
  let mut seen := inputs
  let mut code := []
  for node in nodes do
    let id ← (← node.getObjVal? "id").getStr?
    if seen.contains id || outputs.contains id then throw "duplicate driver"
    let op ← lookup opcodes (← (← node.getObjVal? "op").getStr?)
    let args ← (← node.getObjVal? "args").getArr?
    let arity := if op < 2 then 0 else if op == 2 then 1 else 2
    unless args.size == arity do throw "wrong arity"
    let mut resolved := []
    for arg in args do
      let key ← arg.getStr?
      unless seen.contains key do throw "unknown or forward reference"
      resolved := resolved ++ [← resolve key]
    let dst ← resolve id
    let x := resolved.head?.getD dst
    let y := (resolved.get? 1).getD dst
    code := code ++ [(op,dst,x,y)]
    seen := id :: seen
  return code

abbrev Pair := List (Gate Nat) × List (Gate Slot)

def decode (s : String) : Except String Pair := do
  let file ← Json.parse s
  let src ← file.getObjVal? "source"
  let dst ← file.getObjVal? "target"
  let ports ← (← src.getObjVal? "ports").getArr?
  unless (← dst.getObjVal? "ports") == .arr ports &&
         (← src.getObjVal? "module") == (← dst.getObjVal? "module") &&
         (← src.getObjVal? "ir_version") == .str "logic-ir/1.0" &&
         (← dst.getObjVal? "ir_version") == .str "logic-ir/1.0" do throw "interface changed"
  let _ ← namesOf ports "name"
  let mut inputs := []
  let mut outputs := []
  let mut roots := []
  for p in ports do
    let name ← (← p.getObjVal? "name").getStr?
    unless (← p.getObjVal? "width") == toJson 1 do throw "expected scalar"
    match (← p.getObjVal? "direction").getStr? with
    | .ok "input" => inputs := name :: inputs
    | .ok "output" =>
      outputs := name :: outputs
      roots := (← (← p.getObjVal? "source").getStr?) :: roots
    | _ => throw "invalid port"
  let nodes ← (← src.getObjVal? "nodes").getArr?
  let original := inputs ++ (← namesOf nodes "id")
  if roots.isEmpty || !roots.all original.contains then throw "bad output"
  let source ← gates nodes inputs outputs (lookup original)
  let mut slots : List (String × Slot) := []
  let mut owners := []
  for item in (← (← file.getObjVal? "witness").getArr?) do
    let name ← (← item.getObjVal? "id").getStr?
    let owner ← lookup original name
    let wires ← (← item.getObjVal? "wires").getArr?
    unless wires.size == 3 && !owners.contains owner &&
           source.any (fun g => g.1 == 7 && g.2.1 == owner) do throw "invalid owner"
    owners := owner :: owners
    for j in [:3] do
      let wire ← wires[j]!.getStr?
      if wire.isEmpty || original.contains wire || outputs.contains wire ||
         slots.any (fun p => p.1 == wire) then throw "temporary wire collision"
      slots := (wire,j+1,owner) :: slots
  let table := slots
  let resolve := fun (id : String) => do
    if let some (_,addr) := table.find? (fun p => p.1 == id) then return addr
    return (0, ← lookup original id)
  let target ← gates (← (← dst.getObjVal? "nodes").getArr?) inputs outputs resolve
  return (source,target)

elab "readWitness" : term => do
  let text ← IO.FS.readFile "witness.json"
  match decode text with
  | .ok pair => return toExpr (text, pair)
  | .error e => throwError "witness: {e}"

def frozen : String × Pair := readWitness
def actual : Pair := frozen.2

set_option maxRecDepth 8192 in
set_option maxHeartbeats 4000000 in
theorem matchesRule : actual.2 = lower actual.1 := by decide

theorem preserves (s : State Nat) (t : State Slot) (h : Agree s t) :
    Agree (run actual.1 s) (run actual.2 t) := by
  rw [matchesRule]
  exact lowerCorrect actual.1 s t h

#print axioms matchesRule
#print axioms preserves
end Check
