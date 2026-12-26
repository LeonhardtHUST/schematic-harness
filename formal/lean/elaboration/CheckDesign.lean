import Packed
import ReadArtifact

open Lean
namespace Hierarchy.Design
set_option synthInstance.maxSize 20000
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

abbrev Configuration := Option (String × Env)
abbrev Input := (String × String) × HDL.Bytes × Text × Configuration × Text × HDL.Artifact

def decode (witness logic : String) (raw : HDL.Bytes) : Except String Input := do
  let file ← Json.parse witness
  let tokens ← file.getObjValAs? Text "tokens"
  let flat ← file.getObjValAs? Text "flat"
  let scalar ← file.getObjValAs? Text "scalar"
  let cfg ← match ← HDL.text file "version" with
    | "hdl-elaboration/1" => do
      let params ← (← file.getObjVal? "parameters").getObj?
      let env ← params.foldM (fun (acc : Env) k v => do pure ((k,← v.getNat?)::acc)) []
      pure (some (← HDL.text file "top", env))
    | "hdl-vector/1" => pure none
    | _ => throw "wrong configuration"
  let candidate ← HDL.fromTokens scalar (← Json.parse logic)
  return ((witness,logic),raw,tokens,cfg,flat,candidate)

elab "readDesign" : term => do
  let raw := (← IO.FS.readBinFile "source.v").data.toList.map UInt8.toNat
  let input ← IO.FS.readFile "elaboration.json"
  let logic ← IO.FS.readFile "logic.json"
  match decode input logic raw with
  | .ok data => return toExpr data
  | .error why => throwError "hierarchy witness: {why}"

def raw (a : Input) := a.2.1
def tokens (a : Input) := a.2.2.1
def config (a : Input) := a.2.2.2.1
def flat (a : Input) := a.2.2.2.2.1
def candidate (a : Input) := a.2.2.2.2.2
def scalar (a : Input) := (candidate a).2.1

def Elaboration (a : Input) :=
  match config a with
  | some (top,params) => Specializes (raw a) top params (flat a)
  | none => tokens a = flat a

def execute (a : Input) (n : Nat) :=
  match config a with
  | some (top,params) => flatten n (tokens a) top params
  | none => some (tokens a)

def Verified (a : Input) :=
  HDL.Scans (raw a) ((tokens a).map HDL.ascii) ∧ Elaboration a ∧
    Packed.Lowers (flat a) (scalar a) ∧ HDL.ValidTokens (candidate a)

theorem chain (a : Input) (lexFuel runFuel : Nat)
    (l : HDL.lex lexFuel (raw a) = some ((tokens a).map HDL.ascii))
    (e : execute a runFuel = some (flat a))
    (v : Packed.scalarize (flat a) = some (scalar a))
    (g : HDL.checkedTokens (candidate a) = true) : Verified a := by
  refine ⟨HDL.accepted _ _ _ l,?_,Packed.sound _ _ v,HDL.validateTokens _ g⟩
  unfold Elaboration
  unfold execute at e
  cases cfg : config a with
  | none =>
    rw [cfg] at e
    exact Option.some.inj e
  | some top =>
    rw [cfg] at e
    exact certify lexFuel runFuel _ _ top.1 top.2 _ l e

def frozen : Input := readDesign

theorem lexical : HDL.lex HDL.fuel (raw frozen) = some ((tokens frozen).map HDL.ascii) := by decide
theorem expansion : execute frozen HDL.fuel = some (flat frozen) := by decide
theorem packedBits : Packed.scalarize (flat frozen) = some (scalar frozen) := by decide
theorem graph : HDL.checkedTokens (candidate frozen) = true := by decide

theorem verified : Verified frozen := chain frozen _ _ lexical expansion packedBits graph

end Hierarchy.Design
