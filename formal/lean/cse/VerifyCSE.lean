import CSE
import GateDecoder

open Lowering Lean CSE
namespace VerifyCSE

-- State names identify registers. Local D port spellings may change in SV.
-- Normalize D by Q identity and preserve each external output independently.
abbrev Shape := String × List String × List String × List String × List Nat ×
  List String × String × String × String × String × Nat
abbrev Data := Shape × List Nat × List Nat × Code × List (Nat × Nat) ×
  (Code × List Nat) × (Code × List Nat)

structure Design where
  shape : Shape
  graph : Check.Source
  nodes : Array Json
  roots : List String

def field (j : Json) (k : String) := do (← j.getObjVal? k).getStr?

def design (ir : Json) : Except String Design := do
  let seq := (← field ir "ir_version") == "sequential-ir/1.0"
  let g ← if seq then ir.getObjVal? "logic" else pure ir
  let graph ← Check.decodeSource g
  let ports ← (← g.getObjVal? "ports").getArr?
  let reg ← if seq then do (← ir.getObjVal? "registers").getArr? else pure #[]
  let qs ← Check.namesOf reg "name"
  let ds ← Check.namesOf reg "next"
  unless qs.all graph.inputs.contains && ds.all graph.outputs.contains do throw "invalid Q/D"
  let bits ← reg.toList.mapM (fun r => do (← r.getObjVal? "reset").getNat?)
  let ext := graph.outputs.reverse.filter (fun n => !ds.contains n)
  let order ← if seq then do
      let names ← (← ir.getObjVal? "portOrder").getArr?
      names.toList.mapM Json.getStr?
    else Check.namesOf ports "name"
  let clock ← if seq then ir.getObjVal? "clock" else pure Json.null
  let reset ← if seq then ir.getObjVal? "reset" else pure Json.null
  let shape : Shape := (← field g "module", graph.inputs, ext, qs, bits, order,
    ← if seq then field clock "name" else pure "",
    ← if seq then field clock "edge" else pure "",
    ← if seq then field reset "name" else pure "",
    ← if seq then field reset "kind" else pure "",
    ← if seq then do (← reset.getObjVal? "active").getNat? else pure 0)
  let mut roots := []
  for name in ds ++ ext do
    let i ← Check.lookup graph.outputs name
    let some j := graph.roots.get? i | throw "missing root"
    let some wire := graph.original.get? j | throw "missing wire"
    roots := wire :: roots
  return ⟨shape,graph,← (← g.getObjVal? "nodes").getArr?,roots.reverse⟩

def decode (text : String) : Except String Data := do
  let data ← Json.parse text
  let src ← design (← data.getObjVal? "source")
  let dst ← design (← data.getObjVal? "target")
  let rb ← design (← data.getObjVal? "readback")
  unless src.shape == dst.shape && src.shape == rb.shape do throw "interface or controls changed"
  let s := src.graph
  let index := Check.lookup s.original
  let nodes ← Check.namesOf src.nodes "id"
  let kept ← Check.namesOf dst.nodes "id"
  let emitted ← Check.namesOf rb.nodes "id"
  let mut aliases : List (Nat × Nat) := []
  for pair in (← (← data.getObjVal? "aliases").getArr?) do
    let fromId ← field pair "removed"
    let toId ← field pair "kept"
    let i ← index fromId
    unless nodes.contains fromId && !kept.contains fromId && kept.contains toId &&
        !aliases.any (fun p => p.1 == i) do throw "invalid alias"
    aliases := (i, ← index toId) :: aliases
  unless kept.length + aliases.length == nodes.length do throw "missing alias"
  let mut names : List (String × String) := []
  for pair in (← (← data.getObjVal? "names").getArr?) do
    let a ← field pair "emitted"
    let b ← field pair "kept"
    unless emitted.contains a && kept.contains b &&
        !names.any (fun p => p.1 == a || p.2 == b) do throw "invalid readback names"
    names := (a,b) :: names
  unless names.length == emitted.length do throw "missing readback names"
  let table := names
  let restore := fun (name : String) => do
    if let some (_,b) := table.find? (fun p => p.1 == name) then return ← index b
    unless s.inputs.contains name do throw "invalid readback input"
    return ← index name
  let after ← Check.gates dst.nodes s.inputs dst.graph.outputs index
  let actual ← Check.gates rb.nodes s.inputs rb.graph.outputs restore
  return (src.shape, ← s.inputs.mapM index, ← src.roots.mapM index, s.code, aliases.reverse,
    (after, ← dst.roots.mapM index), (actual, ← rb.roots.mapM restore))

elab "readCSE" : term => do
  let source ← IO.FS.readFile "source.hdl"
  let output ← IO.FS.readFile "output.hdl"
  let data ← IO.FS.readFile "cse.json"
  match decode data with
  | .ok d => return toExpr ((source,output,data),d)
  | .error err => throwError "CSE: {err}"

def frozen : (String × String × String) × Data := readCSE
def shape := frozen.2.1
def inputs := frozen.2.2.1
def roots := frozen.2.2.2.1
def source := frozen.2.2.2.2.1
def aliases := frozen.2.2.2.2.2.1
def target := frozen.2.2.2.2.2.2.1
def actual := frozen.2.2.2.2.2.2.2

def redirect (i : Nat) :=
  match aliases.find? (fun p => p.1 == i) with
  | some p => p.2
  | none => i

set_option maxRecDepth 8192
set_option maxHeartbeats 6000000

theorem legal : valid inputs roots redirect source target.1 = true ∧
    valid inputs roots redirect source actual.1 = true := by decide

theorem bound : target.2 = roots.map redirect ∧ actual.2 = roots.map redirect := by decide

private theorem reflexive (j : Nat) : (j == j) = true := by
  induction j with
  | zero => rfl
  | succ _ ih => exact ih

private theorem byRoot (s : State Nat) (graph : Code)
    (ok : valid inputs roots redirect source graph = true)
    (js : List Nat) (mem : ∀ j, js.contains j = true → roots.contains j = true) :
    js.map (run source s) = (js.map redirect).map (run graph s) := by
  induction js with
  | nil => rfl
  | cons j js ih =>
    have first : (j :: js).contains j = true := by
      change ((j == j) || js.contains j) = true
      rw [reflexive]
      rfl
    have rest (k : Nat) (h : js.contains k = true) : roots.contains k = true := by
      apply mem k
      change ((k == j) || js.contains k) = true
      rw [h]
      cases (k == j) <;> rfl
    rw [List.map, List.map, List.map, preserves _ _ _ _ _ ok s j (mem j first), ih rest]

theorem equivalent (s : State Nat) :
    roots.map (run source s) = target.2.map (run target.1 s) ∧
    roots.map (run source s) = actual.2.map (run actual.1 s) := by
  rw [bound.1, bound.2]
  exact ⟨byRoot s _ legal.1 roots (fun _ h => h), byRoot s _ legal.2 roots (fun _ h => h)⟩

end VerifyCSE
