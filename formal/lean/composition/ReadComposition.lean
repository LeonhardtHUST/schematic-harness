import ReadSV
import Emission

open Lean HDL SV
namespace Composition
set_option synthInstance.maxSize 20000

def paramJSON (ps : Params) : Json := Json.mkObj (ps.map fun e => (e.1,toJson e.2))

def instanceJSON (top : String) (i : Part) := Json.mkObj [
  ("path",toJson (top ++ "." ++ i.name)),
  ("module",toJson i.body.2.1),
  ("parameters",paramJSON i.body.1.2.2.1),
  ("connections",Json.mkObj (i.connections.map fun e => (e.1,toJson e.2))),
  ("state",toJson (privateQ i))]

def decode (raw : Bytes) (hints ir parameters instances : String) : Except String Candidate := do
  let j ← Json.parse hints
  let top ← text j "top"
  let ts ← (← (← j.getObjVal? "tokens").getArr?).toList.mapM Json.getStr?
  let over ← (← (← j.getObjVal? "overrides").getArr?).toList.mapM readOverride
  let some (d,[]) := (design top over).run ts | throw "independent hierarchy parser rejected input"
  unless (← Json.parse parameters) == paramJSON d.params do throw "parameters disagree"
  unless (← Json.parse instances) == toJson (d.parts.map (instanceJSON d.top)) do
    throw "instance bindings disagree"
  let g ← readIR true d.params (← Json.parse ir)
  return ⟨raw,[hints,ir,parameters,instances],ts,top,over,d,← sorted (expand d).2,g,← sorted g.2⟩

instance : ToExpr Part where
  toTypeExpr := mkConst ``Part
  toExpr x := mkApp4 (mkConst ``Part.mk) (toExpr x.name) (toExpr x.connections)
    (toExpr x.signals) (toExpr x.body)

instance : ToExpr Design where
  toTypeExpr := mkConst ``Design
  toExpr d := mkApp6 (mkConst ``Design.mk) (toExpr d.top) (toExpr d.params)
    (toExpr d.ports) (toExpr d.wires) (toExpr d.ctl) (toExpr d.parts)

instance : ToExpr Candidate where
  toTypeExpr := mkConst ``Candidate
  toExpr c := mkAppN (mkConst ``Candidate.mk) #[toExpr c.source,toExpr c.files,toExpr c.tokens,
    toExpr c.top,toExpr c.params,toExpr c.parsed,toExpr c.left,toExpr c.graph,toExpr c.right]

elab "readComposition" : term => do
  let bytes ← IO.FS.readBinFile "source.sv"
  let hints ← IO.FS.readFile "hints.json"
  let ir ← IO.FS.readFile "sequential.json"
  let params ← IO.FS.readFile "parameters.json"
  let paths ← IO.FS.readFile "instances.json"
  match decode (bytes.data.toList.map UInt8.toNat) hints ir params paths with
  | .error msg => throwError "Cannot decode candidate: {msg}"
  | .ok c => return toExpr c

def readFlat (raw : Bytes) : Except String Emission := do
  let some tokens := lex fuel raw | throw "invalid tokens in flat file"
  let ts := tokens.map fun t => String.mk (t.map Char.ofNat)
  let some (m,[]) := (SV.parser (true,[]) fuel).run ts | throw "invalid flat SV module"
  return ⟨raw,ts,m,← sorted m.2⟩

elab "readEmission" : term => do
  let bytes ← IO.FS.readBinFile "emitted.sv"
  match readFlat (bytes.data.toList.map UInt8.toNat) with
  | .error msg => throwError "Cannot decode output: {msg}"
  | .ok v => return (mkApp4 (mkConst ``Emission.mk) (toExpr v.raw) (toExpr v.tokens)
      (toExpr v.flat) (toExpr v.program))
end Composition
