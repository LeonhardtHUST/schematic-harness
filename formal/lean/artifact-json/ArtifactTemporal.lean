import ArtifactChunks
import ReadTemporal

namespace TemporalProof
open Temporal
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def slices : Slices := readTemporalSlices
def frozen := assemble slices

theorem parts : slices.1.mapM (fun s => Temporal.scan HDL.fuel s.data []) = some slices.2.2.1 := by
  iterate 3
    apply Chunks.block 640
    · artifactEq
  artifactEq

theorem tokens : lexJSON frozen.ir = some frozen.tokens := by
  unfold frozen assemble
  rw [lexJSON]
  change (slices.1.mapM _ >>= _) = _
  rw [parts]
  rfl
theorem config : lexJSON frozen.params = some frozen.pt := by temporalEq
theorem params : finish parameters frozen.pt = some frozen.bindings := by temporalEq

open HDL

-- Each part must return the exact stream passed to the rest of the parser.
private theorem consumed {α β : Type} {p : Grammar α} {q : α → Grammar β}
    {s : Stream} {target : Option (β × Stream)} (v : α) (rest : Stream)
    (first : p.run s = some (v,rest)) (second : (q v).run rest = target) :
    (p >>= q).run s = target := by
  change (p.run s).bind (fun a => (q a.1).run a.2) = _
  rw [first]
  exact second

-- A comma ends the preceding slice. Restore it for nextKey, which reads
-- the comma, key and colon. Matching the colon excludes same-named signals.
private def field (k : String) : Stream :=
  "," :: (slices.2.2.1.dropWhile fun xs => match xs with
    | key :: ":" :: _ => key != "\"" ++ k
    | _ => true).join

private theorem runIR : (machine frozen.bindings).run frozen.tokens =
    some ((frozen.vector,frozen.graph),[]) := by
  first
    | have _ : frozen.vector = false := rfl
      temporalEq
    | rw [machine]
      -- Prefix lengths count tokens through the opening brace, the version
      -- key and colon, the vector tag, then the ports key with its comma.
      apply consumed () (frozen.tokens.drop 1); temporalEq
      apply consumed () (frozen.tokens.drop 3); temporalEq
      apply consumed true (frozen.tokens.drop 4); temporalEq
      dsimp only [if_true]
      apply consumed () (frozen.tokens.drop 7); temporalEq
      apply consumed frozen.graph.1.2.2.2.1 (field "state"); artifactEq
      apply consumed () ((field "state").drop 3); temporalEq
      apply consumed frozen.graph.1.2.2.2.2.1 (field "core"); artifactEq
      -- The core prefix adds a three-token key, opening brace, two-token
      -- version key and the scalar tag. The next bind returns both buses.
      apply consumed () ((field "core").drop 3); temporalEq
      apply consumed () ((field "core").drop 4); temporalEq
      apply consumed () ((field "core").drop 6); temporalEq
      apply consumed () ((field "core").drop 7); temporalEq
      apply consumed (frozen.graph.1.2.2.2.1,frozen.graph.1.2.2.2.2.1) ((field "core").drop 7); temporalEq
      apply consumed frozen.graph.1.1 (field "portOrder"); temporalEq
      apply consumed () ((field "portOrder").drop 3); temporalEq
      apply consumed frozen.graph.1.2.2.2.2.2 (field "registers"); artifactEq
      apply consumed () ((field "registers").drop 3); temporalEq
      apply consumed frozen.graph.1.2.1 (field "logic"); artifactEq
      apply consumed () ((field "logic").drop 3); temporalEq
      -- Only the two closing braces may follow the decoded graph.
      apply consumed frozen.graph.2 ["}","}"]; artifactEq
      temporalEq

theorem ir : finish (machine frozen.bindings) frozen.tokens = some (frozen.vector,frozen.graph) := by
  rw [finish,runIR]
  rfl

theorem evidence : Decodes frozen.ir frozen.params frozen.vector frozen.graph :=
  ⟨frozen.pt,frozen.tokens,frozen.bindings,config,(done _ _ _).mp params,tokens,(done _ _ _).mp ir⟩

theorem correct : decode frozen.ir frozen.params = some (frozen.vector,frozen.graph) :=
  (exactDecode _ _ _ _).mpr evidence
end TemporalProof
