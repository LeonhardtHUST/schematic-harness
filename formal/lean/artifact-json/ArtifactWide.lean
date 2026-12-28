-- Keep the same proof targets as ArtifactProof, splitting the large drawing by field.
import TemporalProof
import ArtifactCase
import ArtifactFields
import ArtifactPins

namespace ArtifactProof
open Artifact ArtifactCase
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

noncomputable def instances := readArtifact "instances.json"
noncomputable def diagram := some Wide.doc
def temporal := TemporalProof.frozen

-- Split lexical evidence, object grammar and the two projections so the
-- kernel need not retain all intermediate conversions simultaneously.
def scanned (r : Option Reading) :=
  r.map (fun t => tokens t.1) = r.map (fun t => some t.2.1)
def parsed (r : Option Reading) :=
  r.map (fun t => Temporal.finish grammar t.2.1) = r.map (fun t => some t.2.2)

theorem checked {r : Option Reading} (l : scanned r) (p : parsed r) : optional parsedOK r := by
  cases r with
  | none => exact True.intro
  | some _ => exact ⟨Option.some.inj l,Option.some.inj p⟩

theorem instanceTokens : instances.map (fun t => tokens t.1) =
    instances.map (fun t => some t.2.1) := by temporalEq
theorem instanceTree : instances.map (fun t => Temporal.finish grammar t.2.1) =
    instances.map (fun t => some t.2.2) := by temporalEq
theorem instanceTable : instances.map (fun t => rows t.2.2) =
    (expectedRows source).map some := by temporalEq

theorem sheetTokens : diagram.map (fun t => tokens t.1) =
    diagram.map (fun t => some t.2.1) := congrArg some Wide.scan
theorem sheetTree : diagram.map (fun t => Temporal.finish grammar t.2.1) =
    diagram.map (fun t => some t.2.2) := congrArg some Wide.complete
theorem sheetPins : diagram.map (fun t => sheet t.2.2) =
    (board.map Diagram.Candidate.sheet).map some := congrArg some Wide.selected

theorem machine : temporal.graph = machineOf source := by temporalEq
theorem decoded : Temporal.Decodes temporal.ir temporal.params true (machineOf source) := by
  rw [← machine]
  exact TemporalProof.evidence

theorem correct : Verified source board temporal.ir temporal.params
    (instances.map Prod.fst) (diagram.map Prod.fst) :=
  verified _ _ _ _ _ _ evidence.1 decoded
    (projected rows _ _ (checked instanceTokens instanceTree) instanceTable)
    (projected sheet _ _ (checked sheetTokens sheetTree) sheetPins) evidence.2
end ArtifactProof
