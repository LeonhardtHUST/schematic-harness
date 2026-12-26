import Adder

open Lean

-- Independent reader for this fixture's Logic IR. Normalize by package and unit,
-- so JSON ordering cannot hide a pin swap or an omitted, unused gate.
def fieldCount (obj : Json) : Except String Nat := do
  return (← obj.getObj?).fold (fun n _ _ => n + 1) 0

def decodeLogic (source : String) : Except String Graph := do
  let doc ← Json.parse source
  let ports ← (← doc.getObjVal? "ports").getArr?
  let nodes ← (← doc.getObjVal? "nodes").getArr?
  unless (← fieldCount doc) == 4 && (← doc.getObjVal? "ir_version") == .str "logic-ir/1.0" &&
         (← doc.getObjVal? "module") == .str "adder" &&
         ports.size == 5 && nodes.size == 13 do throw "wrong module or interface"
  let ground := Json.mkObj [("id", .str "GND"), ("op", .str "zero"), ("args", .arr #[])]
  unless nodes.contains ground do throw "missing constant GND"
  let mut names := ["GND", "VCC", "A", "B", "CIN"]
  let mut gates := []
  for chip in ["U1", "U2", "U3"] do
    for unit in ["A", "B", "C", "D"] do
      let id := chip ++ "." ++ unit
      let some node := nodes.find? (fun n => n.getObjValD "id" == .str id)
        | throw s!"missing {id}"
      let args ← (← node.getObjVal? "args").getArr?
      unless (← fieldCount node) == 3 && (← node.getObjVal? "op") == .str "nand" && args.size == 2 do
        throw s!"expected binary NAND at {id}"
      let x ← args[0]!.getStr?
      let y ← args[1]!.getStr?
      unless names.contains x && names.contains y && x != "VCC" && y != "VCC" do
        throw s!"unknown or forward reference at {id}"
      gates := gates ++ [(slot names x, slot names y)]
      names := names ++ [id]
  let mut outputs := []
  for name in ["A", "B", "CIN", "SUM", "COUT"] do
    let some port := ports.find? (fun p => p.getObjValD "name" == .str name)
      | throw s!"missing {name}"
    let input := names.contains name
    let direction := if input then "input" else "output"
    unless (← fieldCount port) == (if input then 3 else 4) &&
           (← port.getObjVal? "direction") == .str direction &&
           (← port.getObjVal? "width") == toJson 1 do throw s!"bad port {name}"
    if !input then
      let driver ← (← port.getObjVal? "source").getStr?
      unless names.contains driver && driver != "VCC" do throw s!"unknown driver {name}"
      outputs := outputs ++ [slot names driver]
  return (gates, outputs[0]!, outputs[1]!)

elab "readLogic" : term => do
  match decodeLogic (← IO.FS.readFile "logic.json") with
  | .ok graph => return toExpr graph
  | .error msg => throwError "Logic IR decode: {msg}"

def extracted : Graph := readLogic

theorem extractionExact : extracted = candidate := by decide

theorem logicSpec (a b cin : Bool) :
    simulate extracted a b cin = some (spec a b cin) := by
  rw [extractionExact]
  exact fullAdder a b cin

#print axioms extractionExact
#print axioms logicSpec
