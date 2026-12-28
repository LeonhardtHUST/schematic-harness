import ArtifactScan
namespace Wide
open Artifact HDL Temporal
set_option maxHeartbeats 40000000
set_option maxRecDepth 65536

theorem part0 : (member (value 9)).run (suffix 0) = some (atKey 0,"," :: suffix 1) := by temporalEq
theorem part1 : (member (value 9)).run (suffix 1) = some (atKey 1,"," :: suffix 2) := by temporalEq
theorem part2 : (member (value 9)).run (suffix 2) = some (atKey 2,"," :: suffix 3) := by temporalEq
theorem part3 : (member (value 9)).run (suffix 3) = some (atKey 3,"," :: suffix 4) := by temporalEq
theorem part4 : (member (value 9)).run (suffix 4) = some (atKey 4,"," :: suffix 5) := by temporalEq
theorem part5 : (member (value 9)).run (suffix 5) = some (atKey 5,"," :: suffix 6) := by temporalEq
-- The exported nets object has many keys. Check their uniqueness with
-- Scaled.dedup and retain the direct grammar check for reordered objects.
noncomputable def netBody := (suffix 6).drop 3
noncomputable def netKeys := (Artifact.fields (atKey 6).2).getD []
theorem part6 : (member (value 9)).run (suffix 6) = some (atKey 6,"," :: suffix 7) := by
  first
  | apply memberObj (ts:=netBody) (key:="nets") (xs:=netKeys)
    · artifactEq
    · artifactEq
    · rw [← Scaled.dedup]
      artifactEq
    · artifactEq
  | temporalEq
theorem part7 : (member (value 9)).run (suffix 7) = some (atKey 7,"," :: suffix 8) := by temporalEq
theorem part8 : (member (value 9)).run (suffix 8) = some (atKey 8,"," :: suffix 9) := by temporalEq
theorem part9 : (member (value 9)).run (suffix 9) = some (atKey 9,["}"]) := by temporalEq

theorem complete : finish grammar doc.2.1 = some doc.2.2 := by
  apply obj (depth := 9)
  · change (items (member (value 9)) fuel).run (suffix 0) =
      some ([atKey 0,atKey 1,atKey 2,atKey 3,atKey 4,atKey 5,atKey 6,atKey 7,atKey 8,atKey 9],["}"])
    apply cons (suffix 1) part0
    apply cons (suffix 2) part1
    apply cons (suffix 3) part2
    apply cons (suffix 4) part3
    apply cons (suffix 5) part4
    apply cons (suffix 6) part5
    apply cons (suffix 7) part6
    apply cons (suffix 8) part7
    apply cons (suffix 9) part8
    exact last part9
  · temporalEq
  · temporalEq
end Wide
