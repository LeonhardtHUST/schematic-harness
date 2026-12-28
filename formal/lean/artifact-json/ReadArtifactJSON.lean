import ArtifactTables
import ReadTemporal

namespace Artifact
open Lean HDL Temporal

-- Data only. The kernel checks the proposed token stream and tree against
-- the very same raw input before their projections are used in a theorem.
def reify : Nat → ToExpr Value
  | 0 => ⟨fun _ => mkConst ``Value.yes, mkConst ``Value⟩
  | n+1 =>
    let _ : ToExpr Value := reify n
    { toTypeExpr := mkConst ``Value
      toExpr := fun v => match v with
        | .yes => mkConst ``Value.yes
        | .num k => mkApp (mkConst ``Value.num) (toExpr k)
        | .str s => mkApp (mkConst ``Value.str) (toExpr s)
        | .obj xs => mkApp (mkConst ``Value.obj) (toExpr xs)
        | .arr xs => mkApp (mkConst ``Value.arr) (toExpr xs) }

instance : ToExpr Value := reify 10
abbrev Reading := Raw × Stream × Value

elab "readArtifact" file:str : term => do
  let name := file.getString
  if !(← System.FilePath.pathExists name) then return toExpr (none : Option Reading)
  let raw := partition (← IO.FS.readFile name).data
  let some ts := Artifact.tokens raw | throwError "Cannot tokenize {name}"
  let some v := finish grammar ts | throwError "Cannot parse {name}"
  return toExpr (some (raw,ts,v))

elab "artifactRaw" file:str : term => do
  let name := file.getString
  if !(← System.FilePath.pathExists name) then return toExpr (none : Option Raw)
  return toExpr (some (partition (← IO.FS.readFile name).data))

end Artifact
