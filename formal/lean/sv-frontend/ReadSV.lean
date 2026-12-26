import ReadArtifact
import SVTrace

open Lean HDL
namespace SV
set_option synthInstance.maxSize 20000

def index : Json → Except String (Option Nat)
  | .null => pure none
  | x => do pure (some (← x.getNat?))

def readBit (j : Json) : Except String Bit := do
  return (← index (← j.getObjVal? "index"),← text j "name")

def readGroup (state : Bool) (j : Json) : Except String Group := do
  let name ← text j "name"
  let dir ← text j "direction"
  unless (if state then dir == "state" else dir == "input" || dir == "output") do
    throw "invalid group direction"
  let left ← index (← j.getObjVal? "left")
  let right ← index (← j.getObjVal? "right")
  unless left.isSome == right.isSome do throw "inconsistent range"
  let bs ← (← (← j.getObjVal? "bits").getArr?).toList.mapM readBit
  unless (← j.getObjVal? "width") == toJson bs.length do throw "wrong port width"
  return ((name,if state then none else some (dir == "output"),left.bind fun l =>
    right.map fun r => (l,r)),bs)

def readBool (v : Json) : Except String Bool := do
  unless v == toJson 0 || v == toJson 1 do throw "invalid bit"
  return v == toJson 1

def readReg (j : Json) : Except String Reg := do
  return (← text j "name",← text j "next",← readBool (← j.getObjVal? "reset"))

def readIR (vector : Bool) (ps : Params) (j : Json) : Except String Machine := do
  let core ← if vector then do
      unless (← text j "ir_version") == "sequential-vector/1.0" do throw "not vector IR"
      j.getObjVal? "core"
    else pure j
  unless (← text core "ir_version") == "sequential-ir/1.0" do throw "not sequential IR"
  let clk ← core.getObjVal? "clock"
  let rst ← core.getObjVal? "reset"
  let edge ← text clk "edge"
  let kind ← text rst "kind"
  unless ["posedge","negedge"].contains edge && ["sync","async"].contains kind do
    throw "invalid edge or reset mode"
  let ctl := (← text clk "name",edge == "posedge",← text rst "name",
    ← readBool (← rst.getObjVal? "active"),kind == "async")
  let regs ← (← (← core.getObjVal? "registers").getArr?).toList.mapM readReg
  let ns ← (← (← core.getObjVal? "portOrder").getArr?).toList.mapM Json.getStr?
  let logic ← readGraph (← core.getObjVal? "logic")
  let ports ← if vector then do
      (← (← j.getObjVal? "ports").getArr?).toList.mapM (readGroup false)
    else pure (ns.map fun n => group (n,some (has n (outputs logic)),none))
  let state ← if vector then do
      (← (← j.getObjVal? "state").getArr?).toList.mapM (readGroup true)
    else pure []
  return ((ctl,regs,ps,ports,state,ns),logic)

def readOverride (v : Json) : Except String Param := do
  return (← text v "name",← (← v.getObjVal? "value").getNat?)

def read (raw : Bytes) (hints ir params : String) : Except String SV.Bundle := do
  let j ← Json.parse hints
  let ts ← (← (← j.getObjVal? "tokens").getArr?).toList.mapM Json.getStr?
  let vector ← (← j.getObjVal? "vector").getBool?
  let over ← (← (← j.getObjVal? "overrides").getArr?).toList.mapM readOverride
  let cfg := (vector,over)
  let some (a,[]) := (parser cfg fuel).run ts | throw "independent SV grammar rejected input"
  let ps := a.1.2.2.1
  unless (← Json.parse params) == Json.mkObj (ps.map fun p => (p.1,toJson p.2)) do
    throw "specialized parameters disagree with the SV source"
  let b ← readIR vector ps (← Json.parse ir)
  let p ← sorted a.2
  let r ← sorted b.2
  return (hints ++ "\n" ++ ir ++ "\n" ++ params,raw,ts,cfg,a,p,b,r)

instance : ToExpr Shape := inferInstanceAs (ToExpr (Params × List Group × List Group × Names))
instance : ToExpr Interface := inferInstanceAs (ToExpr (Control × List Reg × Shape))
instance : ToExpr Machine := inferInstanceAs (ToExpr (Interface × HDL.Module))

elab "readSVFiles" : term => do
  let bytes ← IO.FS.readBinFile "source.sv"
  let hints ← IO.FS.readFile "hints.json"
  let ir ← IO.FS.readFile "sequential.json"
  let params ← IO.FS.readFile "parameters.json"
  match read (bytes.data.toList.map UInt8.toNat) hints ir params with
  | .error msg => throwError "Cannot decode SV candidate: {msg}"
  | .ok b => return toExpr b
end SV
