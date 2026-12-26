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

structure Source where
  inputs : List String
  outputs : List String
  original : List String
  roots : List Nat
  code : List (Gate Nat)

-- Inputs and outputs are each collected in reverse declaration order.
-- roots and outputs are aligned, including when outputs share a driver.
def decodeSource (src : Json) : Except String Source := do
  unless (← src.getObjVal? "ir_version") == .str "logic-ir/1.0" do throw "invalid IR"
  let ports ← (← src.getObjVal? "ports").getArr?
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
  return ⟨inputs, outputs, original, ← roots.mapM (lookup original), source⟩

def checkInterface (src dst : Json) : Except String Unit := do
  unless (← dst.getObjVal? "ports") == (← src.getObjVal? "ports") &&
         (← src.getObjVal? "module") == (← dst.getObjVal? "module") &&
         (← dst.getObjVal? "ir_version") == .str "logic-ir/1.0" do throw "interface changed"

end Check
