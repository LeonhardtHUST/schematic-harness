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

-- Check the same name and wire predicates against the two indexes.
private theorem inputNames (w : Pins.Pairs) (qs ins : Names) :
    all (fun i => has i qs || w.lookup i == some i) ins =
      all (fun i => Scaled.present i (Scaled.code i) (Scaled.index Scaled.code qs).1 ||
        ConeLookup.get w i == some i) ins := by
  induction ins with
  | nil => rfl
  | cons i ins ih =>
    rw [all,all,ih,ConeLookup.getEq,Scaled.indexed _ _ _]

private theorem holds {b : Bool} (h : b = true) :
    (guard (b = true) : Option Unit) = some () := by
  rw [h]; rfl

private theorem joined {a b : Bool} (x : a = true) (y : b = true) :
    (a && b) = true := by
  rw [x,y]; rfl

theorem schematic : Diagram.extract frozen = some (expected frozen.graph.1 frozen.order) := by
  unfold Diagram.extract
  apply through ()
  · rw [← Scaled.dedup]
    artifactEq
  apply through ()
  · artifactEq
  apply through hints.1
  · artifactEq
  apply through hints.2.1
  · apply Chunks.block 32
    · artifactEq
    artifactEq
  apply through ()
  · rw [inputNames,← Scaled.dedup,← Scaled.dedup,← Scaled.sets Scaled.code,
      ← Scaled.dedup,← Scaled.sets Scaled.code]
    -- Check the last four predicates separately. Each still has to
    -- reduce to true against the same pin table and port order.
    apply holds
    iterate 4 apply joined
    all_goals artifactEq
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
theorem coversOK : covers frozen.graph.1 frozen.graph.2 = true := by
  rw [covers, ← Scaled.inclusion Scaled.code, ← Scaled.inclusion Scaled.code]
  artifactEq
theorem evidence : Diagram.Checked frozen := ⟨controls,orderOK,coversOK,schematic⟩
theorem correct : Diagram.Verified frozen := Diagram.verified _ evidence
end DiagramProof
