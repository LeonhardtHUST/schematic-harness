import Topology
import VerifyFusion
open Lean Lowering Fusion Schedule

namespace VerifySchedule

-- All three ordinary schedules use the addresses of fusion.source, including
-- holes left by removed wires. Fresh wires belong to an XOR and a local slot.
abbrev Data := List (Gate Nat) × List (Gate Nat) × List (Gate Slot) ×
  List (Gate Slot) × List (Gate Slot) × List Nat × List Nat × List Nat

def numbers (file : Json) (key : String) : Except String (List Nat) := do
  let ns ← (← file.getObjVal? key).getArr?
  if ns.size > 4096 then throw "schedule too large"
  let mut out := []
  for n in ns do
    let i ← n.getNat?
    if i >= 4096 then throw "index too large"
    out := i :: out
  return out.reverse

def nodes (g : Json) := do (← g.getObjVal? "nodes").getArr?

def decode (fusionText planText lowerText : String) : Except String Data := do
  let src ← (← Json.parse fusionText).getObjVal? "source"
  let ref ← Check.decodeSource src
  let plan ← Json.parse planText
  let lowering ← Json.parse lowerText
  let orig ← plan.getObjVal? "original"
  let prep ← lowering.getObjVal? "source"
  let dst ← lowering.getObjVal? "target"
  for g in [orig, prep, dst] do
    Check.checkInterface src g
  let resolve := Check.lookup ref.original
  let first ← Check.gates (← nodes orig) ref.inputs ref.outputs resolve
  let second ← Check.gates (← nodes prep) ref.inputs ref.outputs resolve
  let names := ref.inputs ++ (← Check.namesOf (← nodes prep) "id")
  let mut localWires : List (String × Slot) := []
  let mut owners := []
  for entry in (← (← lowering.getObjVal? "witness").getArr?) do
    let id ← (← entry.getObjVal? "id").getStr?
    let owner ← resolve id
    let wires ← (← entry.getObjVal? "wires").getArr?
    unless wires.size == 3 && !owners.contains owner &&
         second.any (fun g => g.1 == 7 && g.2.1 == owner) do throw "invalid XOR owner"
    owners := owner :: owners
    for j in [:3] do
      let name ← wires[j]!.getStr?
      if name.isEmpty || names.contains name || ref.outputs.contains name ||
         localWires.any (fun pair => pair.1 == name) then throw "fresh wire collision"
      localWires := (name, j+1, owner) :: localWires
  let scratch := localWires
  let slot := fun (name : String) => do
    if let some (_, address) := scratch.find? (fun p => p.1 == name) then return address
    unless names.contains name do throw "wire not in fused graph"
    return (0, ← resolve name)
  let expanded ← Check.gates (← nodes dst) ref.inputs ref.outputs slot
  let mut erased := []
  for i in (← numbers plan "dead") do
    let some g := expanded.get? i | throw "dead index out of range"
    erased := g :: erased

  -- Check that emitted names induce a bijection on live internal signals,
  -- preserve every port position, and select the same output addresses.
  let rb ← plan.getObjVal? "readback"
  let _ ← Check.decodeSource rb
  unless (← rb.getObjVal? "module") == (← src.getObjVal? "module") do throw "module changed"
  let sourceNames ← Check.namesOf (← nodes dst) "id"
  let targetNames ← Check.namesOf (← nodes rb) "id"
  let mut pairs : List (String × String) := []
  for pair in (← (← plan.getObjVal? "names").getArr?) do
    let keys ← pair.getArr?
    unless keys.size == 2 do throw "malformed renaming"
    let a ← keys[0]!.getStr?
    let b ← keys[1]!.getStr?
    unless sourceNames.contains a && targetNames.contains b &&
      !pairs.any (fun p => p.1 == a || p.2 == b) do throw "invalid renaming"
    pairs := (a,b) :: pairs
  unless pairs.length == targetNames.length do throw "incomplete renaming"
  let renames := pairs
  let emittedSlot := fun (name : String) => do
    if let some (original, _) := renames.find? (fun p => p.2 == name) then
      return ← slot original
    unless ref.inputs.contains name do throw "unknown emitted wire"
    return (0, ← resolve name)
  let expected ← (← src.getObjVal? "ports").getArr?
  let actual ← (← rb.getObjVal? "ports").getArr?
  unless expected.size == actual.size do throw "port count changed"
  for a in expected, b in actual do
    let direction ← a.getObjVal? "direction"
    unless (← a.getObjVal? "name") == (← b.getObjVal? "name") &&
           direction == (← b.getObjVal? "direction") do throw "port order changed"
    if direction == .str "output" then
      let original ← resolve (← (← a.getObjVal? "source").getStr?)
      let output ← emittedSlot (← (← b.getObjVal? "source").getStr?)
      unless output == (0,original) do throw "output changed"
  let emitted ← Check.gates (← nodes rb) ref.inputs ref.outputs emittedSlot
  return (first, second, expanded, emitted, erased.reverse,
     ← numbers plan "pre", ← numbers plan "mid", ← numbers plan "post")

elab "readSchedule" : term => do
  let plan ← IO.FS.readFile "schedule.json"
  let lowerText ← IO.FS.readFile "lowering.json"
  let fusionText ← IO.FS.readFile "fusion.json"
  let input ← IO.FS.readFile "input.v"
  let output ← IO.FS.readFile "structural.v"
  match decode fusionText plan lowerText with
  | .ok d => return toExpr ((input, output, plan, lowerText, fusionText), d)
  | .error e => throwError "schedule: {e}"

def frozen : (String × String × String × String × String) × Data := readSchedule
def original := frozen.2.1
def prepared := frozen.2.2.1
def expanded := frozen.2.2.2.1
def emitted := frozen.2.2.2.2.1
def dead := frozen.2.2.2.2.2.1
def pre := frozen.2.2.2.2.2.2.1
def mid := frozen.2.2.2.2.2.2.2.1
def post := frozen.2.2.2.2.2.2.2.2

open VerifyFusion
set_option maxRecDepth 8192
set_option maxHeartbeats 6000000

theorem linked : frozen.1.2.2.2.2 = VerifyFusion.frozen.1 := rfl
theorem initial : replay pre original = some before := by decide
theorem between : replay mid after = some prepared := by decide
theorem expansion : expanded = lower prepared := by decide
theorem readback : replay post expanded = some (emitted ++ dead) := by decide

def known (i : Nat) : Bool := decide (i < ports.1.length)
def available (w : Slot) : Bool := (w.1 == 0) && known w.2

theorem wellOrdered :
    ordered before known = true ∧ ordered prepared known = true ∧
    ordered (emitted ++ dead) available = true := by
  rw [← topology _ _ _ initial known, ← topology _ _ _ between known,
    ← topology _ _ _ readback available]
  decide

def silent : List Nat → List (Gate Slot) → Bool
  | [], _ => true
  | i :: is, gs => untouched (0,i) gs && silent is gs

private theorem atRoot (roots : List Nat) (gs : List (Gate Slot)) (i : Nat)
    (ok : silent roots gs = true) (out : roots.contains i = true) : untouched (0,i) gs = true := by
  induction roots with
  | nil => contradiction
  | cons j js ih =>
    rw [silent] at ok
    cases hj : untouched (0,j) gs with
    | false => rw [hj] at ok; contradiction
    | true =>
      rw [hj] at ok
      change ((i == j) || js.contains i) = true at out
      cases he : i == j with
      | true => rw [Nat.eq_of_beq_eq_true he, hj]
      | false => rw [he] at out; exact ih ok out

theorem erased : silent roots dead = true := by decide

theorem equivalent (s : State Nat) (t : State Slot) (h : Agree s t)
    (i : Nat) (out : roots.contains i = true) : run original s i = run emitted t (0,i) := by
  apply compose roots original prepared blocks emitted dead pre mid post _ admissible _ _ s t h i out
  · exact atRoot roots dead i erased out
  · rw [matchesRule.1]
    exact initial
  · rw [matchesRule.2.1]
    exact between
  · rw [← expansion]
    exact readback

end VerifySchedule
