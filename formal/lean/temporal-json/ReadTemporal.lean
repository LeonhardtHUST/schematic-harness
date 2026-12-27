import ReadSV
import Temporal

open Lean HDL SV
namespace Temporal

structure Reading where
  ir : Raw
  params : Raw
  tokens : Stream
  pt : Stream
  bindings : Params
  vector : Bool
  graph : Machine

-- Only data crosses the boundary. Both token streams and the old
-- SV.readIR projection must independently satisfy the kernel parser.
def read (irText paramText : String) : Except String Reading := do
  let ir := partition irText.data
  let params := partition paramText.data
  let some ts := lexJSON ir | throw "invalid JSON text"
  let some pt := lexJSON params | throw "invalid parameter text"
  let some ps := finish parameters pt | throw "invalid parameter object"
  let input ← Json.parse irText
  let vector := (← text input "ir_version") == "sequential-vector/1.0"
  let m ← readIR vector ps input
  return ⟨ir,params,ts,pt,ps,vector,m⟩

instance : ToExpr Reading where
  toTypeExpr := mkConst ``Reading
  toExpr r := mkAppN (mkConst ``Reading.mk) #[toExpr r.ir,toExpr r.params,toExpr r.tokens,
    toExpr r.pt,toExpr r.bindings,toExpr r.vector,toExpr r.graph]

elab "readTemporalFiles" : term => do
  let ir ← IO.FS.readFile "sequential.json"
  let params ← IO.FS.readFile "parameters.json"
  match read ir params with
  | .ok r => return toExpr r
  | .error msg => throwError "Unable to read temporal candidate: {msg}"

end Temporal

-- Re-run the projection shared with ReadSV and ReadComposition, taking
-- every parameter value from Lean.Json in its original declaration order.
elab "legacyIR" : term => do
  let ir ← IO.FS.readFile "sequential.json"
  let params ← IO.FS.readFile "parameters.json"
  let some ps := Temporal.lexJSON (Temporal.partition params.data) >>= Temporal.finish Temporal.parameters
    | throwError "invalid parameter list"
  let result : Except String (Bool × Machine) := do
    let input ← Json.parse ir
    let file ← Json.parse params
    let values ← ps.mapM fun p => do pure (p.1,← (← file.getObjVal? p.1).getNat?)
    let vector := (← text input "ir_version") == "sequential-vector/1.0"
    return (vector,← SV.readIR vector values input)
  match result with
  | .ok v => return toExpr v
  | .error why => throwError "SV.readIR: {why}"

elab "rawTemporalFiles" : term => do
  let ir ← IO.FS.readFile "sequential.json"
  let params ← IO.FS.readFile "parameters.json"
  return toExpr (Temporal.partition ir.data,Temporal.partition params.data)

-- Submit Eq.refl of the result. Only the kernel reduces the parser,
-- avoiding an additional conversion of the full stream in the elaborator.
elab "temporalEq" : tactic => do
  let goal ← Elab.Tactic.getMainGoal
  let t ← instantiateMVars (← goal.getType)
  let_expr Eq a _ rhs := t | throwError "expected equation"
  goal.assign (mkApp2 (mkConst ``Eq.refl [.succ .zero]) a rhs)
  Elab.Tactic.replaceMainGoal []
