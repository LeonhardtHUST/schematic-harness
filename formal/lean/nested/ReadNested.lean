import VerifyNested

open Lean HDL SV Composition
namespace Nested
set_option synthInstance.maxSize 20000

def row (path : String) (rename : String → String) (i : Part) : Json := Json.mkObj [
  ("path",toJson (path ++ "." ++ i.name)),
  ("module",toJson i.body.2.1),
  ("parameters",paramJSON i.body.1.2.2.1),
  ("connections",Json.mkObj (i.connections.map fun e => (e.1,toJson e.2))),
  ("state",toJson ((privateQ i).map rename))]

def table : Forest → String → (String → String) → List Json
  | .nil,_,_ => []
  | .leaf i rest,path,f => row path f i :: table rest path f
  | .branch i inner rest,path,f =>
    row path f i :: (table inner (path ++ "." ++ i.name) (f ∘ resolve i) ++ table rest path f)

def load (raw : Bytes) (hints ir parameters instances : String) :
    Except String (Candidate × Forest) := do
  let j ← Json.parse hints
  let top ← text j "top"
  let ts ← (← (← j.getObjVal? "tokens").getArr?).toList.mapM Json.getStr?
  let over ← (← (← j.getObjVal? "overrides").getArr?).toList.mapM readOverride
  let some ((d,t),[]) := (parse top over).run ts | throw "nested hierarchy rejected"
  unless (← Json.parse parameters) == paramJSON d.params do throw "parameters disagree"
  unless (← Json.parse instances) == toJson (table t d.top id) do
    throw "instance bindings disagree"
  let g ← readIR true d.params (← Json.parse ir)
  return (⟨raw,[hints,ir,parameters,instances],ts,top,over,d,
           ← sorted (expand d).2,g,← sorted g.2⟩,t)

def treeExpr : Forest → Expr
  | .nil => mkConst ``Forest.nil
  | .leaf i rest => mkApp2 (mkConst ``Forest.leaf) (toExpr i) (treeExpr rest)
  | .branch i inner rest =>
    mkApp3 (mkConst ``Forest.branch) (toExpr i) (treeExpr inner) (treeExpr rest)

instance : ToExpr Forest where
  toTypeExpr := mkConst ``Forest
  toExpr := treeExpr

elab "readNested" : term => do
  let bytes ← IO.FS.readBinFile "source.sv"
  let hints ← IO.FS.readFile "hints.json"
  let ir ← IO.FS.readFile "sequential.json"
  let params ← IO.FS.readFile "parameters.json"
  let paths ← IO.FS.readFile "instances.json"
  match load (bytes.data.toList.map UInt8.toNat) hints ir params paths with
  | .error msg => throwError "Cannot decode candidate: {msg}"
  | .ok c => return toExpr c

end Nested
