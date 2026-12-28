import ArtifactDrivers
import ConeLookup
open Diagram HDL SV Lean
namespace DiagramProof
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

private theorem select (gates : List Pins.Gate) (signals : Names) (f : Bool → Bool) :
    gates.filter (fun g => f (has g.net signals)) =
      gates.filter (fun g => f (Scaled.present g.net (Scaled.code g.net) (Scaled.index Scaled.code signals).1)) := by
  induction gates with
  | nil => rfl
  | cons g gs ih => rw [List.filter.eq_2, List.filter.eq_2, Scaled.indexed _ _ _, ih]

private theorem active (gates : List Pins.Gate) (signals : Names) :
    gates.filter (fun g => has g.net signals) =
      gates.filter (fun g => Scaled.present g.net (Scaled.code g.net) (Scaled.index Scaled.code signals).1) :=
  select gates signals id

theorem schematic : Diagram.extract frozen = some (expected frozen.graph.1 frozen.order) := by
  unfold Diagram.extract
  apply through ()
  · artifactEq
  apply through ()
  · artifactEq
  apply through hints.1
  · artifactEq
  apply through hints.2.1
  · artifactEq
  apply through ()
  · artifactEq
  apply through ()
  · rw [← Scaled.dedup,← Scaled.sets Scaled.code]
    artifactEq
  apply through hints.2.2
  · rw [← ConeLookup.mapEq (ConeLookup.getEq frozen.wires)]
    artifactEq
  apply through ()
  · rw [select _ _ Bool.not,active,← Scaled.dedup,← Scaled.dedup,← Scaled.sets Scaled.code]
    artifactEq
  apply through frozen.order
  · exact implementation
  rfl

theorem controls : Diagram.control frozen.graph.1 := ⟨rfl,rfl,rfl⟩
theorem coversOK : covers frozen.graph.1 frozen.graph.2 = true := rfl
theorem evidence : Diagram.Checked frozen := ⟨controls,orderOK,coversOK,schematic⟩
theorem correct : Diagram.Verified frozen := Diagram.verified _ evidence
end DiagramProof
