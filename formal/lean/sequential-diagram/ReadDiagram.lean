import Extract

open Lean HDL
namespace Diagram
set_option synthInstance.maxSize 20000

def entries (obj : Json) : Except String (List (String × Json)) := do
  return (← obj.getObj?).fold (init := []) (fun xs k v => (k,v)::xs)

def pairsText (obj : Json) (start := "") : Except String Names := do
  let rows ← (← entries obj).mapM fun (k,v) => do pure [start ++ k,← v.getStr?]
  return List.join rows

def chip (j : Json) : Except String Chip := do
  let optional := fun key => ((text j key).toOption.getD "")
  let header := [← text j "id",← text j "type",← text j "device_class",optional "value",optional "device_kind"]
  let terminals ← pairsText (← j.getObjVal? "terminals")
  let obj := fun key => (j.getObjVal? key).toOption.getD (Json.mkObj [])
  let supply ← pairsText (obj "power_unit_connections")
  let req ← ((← ((j.getObjVal? "required_supply_pins").toOption.getD (.arr #[])).getArr?).toList.mapM Json.getStr?)
  let roles ← (← entries (obj "package_units")).mapM fun (k,v) => pairsText v (k ++ ".")
  return (header,terminals,supply,req,List.join roles)

def port (j : Json) : Except String Pin := do
  let direction ← text j "direction"
  unless ["input","output"].contains direction do throw "invalid direction"
  return (← text j "name",direction == "output",← text j "net")

def load (source diagram hints : String) : Except String Candidate := do
  let ir ← Json.parse source
  let machine ← SV.readIR ((← text ir "ir_version") == "sequential-vector/1.0") [] ir
  let input ← Json.parse diagram
  let doc ← if input.getObjValD "format" == .str "schematic-project/1" then
    input.getObjVal? "ir" else pure input
  let src ← doc.getObjVal? "source"
  unless (← text doc "ir_version") == "schematic-ir/1.0" && (← text src "kind") == "generated" &&
    (← text doc "read_status") == "born-digital" do throw "expected generated drawing"
  let parts ← (← (← doc.getObjVal? "components").getArr?).toList.mapM chip
  let ports ← (← (← src.getObjVal? "sequential_ports").getArr?).toList.mapM port
  let sheet := (← text doc "document_id",ports,parts)
  let wires ← (← (← Json.parse hints).getArr?).toList.mapM fun item => do
    let [k,v] := (← item.getArr?).toList | throw "invalid wire hint"
    pure (← k.getStr?,← v.getStr?)
  return ⟨[source,diagram,hints],machine,← sorted machine.2,wires,sheet⟩

instance : ToExpr Candidate where
  toTypeExpr := mkConst ``Candidate
  toExpr c := mkApp5 (mkConst ``Candidate.mk) (toExpr c.files) (toExpr c.graph)
    (toExpr c.order) (toExpr c.wires) (toExpr c.sheet)

elab "readDiagramFiles" : term => do
  let source ← IO.FS.readFile "sequential.json"
  let diagram ← IO.FS.readFile "diagram.json"
  let hints ← IO.FS.readFile "hints.json"
  match load source diagram hints with
  | .error msg => throwError "Cannot decode diagram: {msg}"
  | .ok c => return toExpr c
end Diagram
