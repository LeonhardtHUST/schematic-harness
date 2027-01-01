import TemporalProof
import ArtifactCase
import NestedLookup
import ArtifactFields
import ArtifactPins

namespace ArtifactProof
open Artifact ArtifactCase
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

noncomputable def instances := readArtifact "instances.json"
noncomputable def diagram := some Wide.doc
def temporal := TemporalProof.frozen

section
open Composition Nested

-- Compare the full table, including structural instances. Carry the
-- enclosing renaming as a pointwise invariant, so lookup buckets only
-- change evaluation cost and never identify colliding names.
private def indexedRow (path : String) (f : String → String) (i : Part) : Row :=
  (path ++ "." ++ i.name,i.body.2.1,sorted i.body.1.2.2.1,
   sorted i.connections,(NestedFast.labels i).map f)

private def indexedRows : Forest → String → (String → String) → List Row
  | .nil,_,_ => []
  | .leaf i rest,path,f => indexedRow path f i :: indexedRows rest path f
  | .branch i inner rest,path,f =>
    indexedRow path f i :: (indexedRows inner (path ++ "." ++ i.name) (f ∘ NestedFast.rename i) ++
      indexedRows rest path f)

private theorem maps {α β : Type} {f g : α → β} (xs : List α) (h : ∀ a, f a = g a) :
    xs.map f = xs.map g := by
  induction xs with
  | nil => rfl
  | cons x xs ih => rw [List.map_cons,List.map_cons,h,ih]

private theorem rowEq (i : Part) (path : String) (f g : String → String) (h : ∀ n, f n = g n) :
    indexedRow path f i = Artifact.row path g i := by
  have eq : NestedFast.labels i = privateQ i := maps _ fun _ => NestedFast.renameEq i _
  rw [indexedRow,Artifact.row,eq,maps _ h]

private theorem tableEq (t : Forest) (path : String) (f g : String → String) (h : ∀ n, f n = g n) :
    indexedRows t path f = Artifact.table t path g := by
  induction t generalizing path f g with
  | nil => rfl
  | leaf i rest ih =>
    rw [indexedRows,Artifact.table,rowEq i path f g h,ih path f g h]
  | branch i inner rest child tail =>
    have step : ∀ n, (f ∘ NestedFast.rename i) n = (g ∘ resolve i) n := by
      intro n
      dsimp only [Function.comp]
      rw [h,NestedFast.renameEq]
    rw [indexedRows,Artifact.table,rowEq i path f g h,tail path f g h,child _ _ _ step]

end

private theorem checked {r : Option Reading}
    (l : r.map (fun t => tokens t.1) = r.map (fun t => some t.2.1))
    (p : r.map (fun t => Temporal.finish grammar t.2.1) = r.map (fun t => some t.2.2)) :
    optional parsedOK r := by
  cases r with
  | none => exact True.intro
  | some _ => exact ⟨Option.some.inj l,Option.some.inj p⟩

theorem instanceTokens : instances.map (fun t => tokens t.1) =
    instances.map (fun t => some t.2.1) := by temporalEq
theorem instanceTree : instances.map (fun t => Temporal.finish grammar t.2.1) =
    instances.map (fun t => some t.2.2) := by temporalEq
theorem instanceTable : instances.map (fun t => rows t.2.2) =
    (expectedRows source).map some := by
  change _ = some (some (Artifact.table NestedProof.t NestedProof.frozen.parsed.top id))
  rw [← tableEq _ _ id id (fun _ => rfl)]
  temporalEq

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
