import Adder
import Program

open Lean

def bit (obj : Json) (key : String) : Except String Nat := do
  let bits ← (← obj.getObjVal? key).getArr?
  unless bits.size == 1 do throw s!"expected scalar {key}"
  bits[0]!.getNat?

def decodeYosys (source : String) : Except String Program := do
  let modules ← (← Json.parse source).getObjVal? "modules"
  let top ← modules.getObjVal? "adder"
  unless modules == Json.mkObj [("adder", top)] do throw "expected one module"
  let ports ← top.getObjVal? "ports"
  let mut ids := []
  for name in ["A", "B", "CIN", "SUM", "COUT"] do
    let port ← ports.getObjVal? name
    let dir := if ids.length < 3 then "input" else "output"
    unless (← port.getObjVal? "direction") == .str dir do throw s!"bad direction {name}"
    let id ← bit port "bits"
    if ids.contains id then throw "aliased ports"
    ids := ids ++ [id]
  unless (← ports.getObj?).fold (fun n _ _ => n + 1) 0 == 5 do throw "extra ports"
  let mut pending := []
  let cells := (← (← top.getObjVal? "cells").getObj?).fold (fun xs _ c => c :: xs) []
  for cell in cells do
    let pins ← cell.getObjVal? "connections"
    let a ← bit pins "A"
    let y ← bit pins "Y"
    let b ← match (← cell.getObjVal? "type").getStr? with
      | .ok "$and" => do pure (some (← bit pins "B"))
      | .ok "$not" => pure none
      | _ => throw "unsupported cell"
    let pinCount := (← pins.getObj?).fold (fun n _ _ => n + 1) 0
    unless pinCount == (if b.isSome then 3 else 2) do throw "extra cell pins"
    pending := (a,b,y) :: pending
  unless pending.length == 18 do throw "expected 18 cells"
  let mut wires := ids.take 3
  let mut ops := []
  for _ in [:pending.length] do
    let some (a,b,y) := pending.find? (fun (a,b,_) =>
        wires.contains a && (b.map wires.contains).getD true)
      | throw "cycle or missing input"
    if wires.contains y then throw "duplicate driver"
    let index := fun id => (wires.takeWhile (fun w => w != id)).length
    ops := ops ++ [(index a, b.map index)]
    wires := wires ++ [y]
    pending := pending.erase (a,b,y)
  unless (ids.drop 3).all wires.contains do throw "undriven output"
  let outputs := (ids.drop 3).map (fun id => (wires.takeWhile (fun w => w != id)).length)
  return (ops, outputs[0]!, outputs[1]!)

elab "readNetlist" : term => do
  let source ← IO.FS.readFile "netlist.json"
  match decodeYosys source with
  | .ok graph => return toExpr graph
  | .error msg => throwError "netlist decode: {msg}"

def readback : Program := readNetlist

theorem equivalent (a b cin : Bool) :
    execute readback a b cin = simulate candidate a b cin := by
  cases a <;> cases b <;> cases cin <;> decide

theorem readbackSpec (a b cin : Bool) :
    execute readback a b cin = some (spec a b cin) :=
  (equivalent a b cin).trans (fullAdder a b cin)

theorem parsedSpec (a b cin : Bool) :
    (Circuit.parse readback).map (Circuit.interpret a b cin) = some (spec a b cin) :=
  (parseCorrect readback a b cin).trans (readbackSpec a b cin)

#print axioms parsedSpec
#print axioms equivalent
#print axioms readbackSpec
