import Lean
import Validation

-- Only the elaborator uses IO and JSON. User data is reified as literals
-- and constructors. No part of the input is interpolated as Lean syntax.
open Lean
namespace HDL
set_option synthInstance.maxSize 10000

def quoteTerm : Term → Expr
  | .ref s => mkApp (mkConst ``Term.ref) (toExpr s)
  | .bit b => mkApp (mkConst ``Term.bit) (toExpr b)
  | .inv t => mkApp (mkConst ``Term.inv) (quoteTerm t)
  | .bin op a b => mkApp3 (mkConst ``Term.bin) (toExpr op) (quoteTerm a) (quoteTerm b)
  | .mux a b c => mkApp3 (mkConst ``Term.mux) (quoteTerm a) (quoteTerm b) (quoteTerm c)

instance : ToExpr Term where
  toTypeExpr := mkConst ``Term
  toExpr := quoteTerm

def text (j : Json) (key : String) : Except String String := do
  (← j.getObjVal? key).getStr?

def readNode (j : Json) : Except String Net := do
  let id ← text j "id"
  let op ← text j "op"
  let args ← (← (← j.getObjVal? "args").getArr?).toList.mapM Json.getStr?
  match op, args with
  | "zero", [] => return (id,.bit false)
  | "one", [] => return (id,.bit true)
  | "not", [a] => return (id,.inv (.ref a))
  | k, [a,b] =>
    unless gateOp k > 2 do throw "not a binary operation"
    return (id, .bin (gateOp k) (.ref a) (.ref b))
  | _, _ => throw "invalid gate or arity"

def readGraph (j : Json) : Except String Module := do
  unless (← text j "ir_version") == "logic-ir/1.0" do throw "not Logic IR"
  let name ← text j "module"
  let nodes ← (← (← j.getObjVal? "nodes").getArr?).toList.mapM readNode
  let mut ps := []
  let mut ys := []
  for p in ← (← j.getObjVal? "ports").getArr? do
    let id ← text p "name"
    unless (← p.getObjVal? "width") == toJson 1 do throw "non-scalar port"
    match ← text p "direction" with
    | "input" => ps := (id,false) :: ps
    | "output" =>
      ps := (id,true) :: ps
      ys := (id,Term.ref (← text p "source")) :: ys
    | _ => throw "invalid direction"
  if ys.isEmpty then throw "no observable outputs"
  return (name,ps.reverse,nodes.map Prod.fst,nodes ++ ys.reverse)

-- This is an untrusted hint generator. certified checks the permutation,
-- declarations and every read dependency independently in the kernel.
def sorted (m : Module) : Except String Program := do
  let mut known := inputs m
  let mut rest := equations m
  let mut out := []
  for _ in [:rest.length] do
    let some g := rest.find? (fun p => reads known p.2) | throw "unresolved equation"
    rest := rest.filter (fun p => p.1 != g.1)
    known := g.1 :: known
    out := g :: out
  return out.reverse

def fromTokens (ts : List String) (ir : Json) : Except String Artifact := do
  let some (m,[]) := (scalar fuel).run ts | throw "independent grammar rejected the module"
  let graph ← readGraph ir
  return ([],ts,m,← sorted m,graph,← sorted graph)

def fromFile (bytes : Bytes) (j : Json) : Except String Artifact := do
  let ts ← (← (← j.getObjVal? "tokens").getArr?).toList.mapM Json.getStr?
  let a ← fromTokens ts (← j.getObjVal? "logic")
  return (bytes,a.2)

def readBundle (json : String) (raw ref : Bytes) : Except String Bundle := do
  let j ← Json.parse json
  let diagram ← readGraph (← j.getObjVal? "diagram")
  let a ← fromFile raw (← j.getObjVal? "actual")
  let r ← j.getObjVal? "reference"
  let other ← if r == .null then pure none else do pure (some (← fromFile ref r))
  return (json,(diagram,← sorted diagram),a,other)

elab "readBundleFiles" : term => do
  let json ← IO.FS.readFile "candidate.json"
  let raw ← IO.FS.readBinFile "actual.v"
  let ref ← IO.FS.readBinFile "reference.v"
  match readBundle json (raw.data.toList.map UInt8.toNat) (ref.data.toList.map UInt8.toNat) with
  | .ok b => return toExpr b
  | .error msg => throwError "Invalid candidate: {msg}"
end HDL
