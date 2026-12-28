import ArtifactProof

namespace Rejected
open Artifact ArtifactCase Temporal
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000
set_option synthInstance.maxSize 20000

def parse (s : String) := Artifact.tokens (partition s.data) >>= finish grammar

theorem duplicate : parse "{\"name\":\"a\",\"name\":\"a\"}" = none := by temporalEq
theorem escaped : parse "{\"A\":\"1\",\"\\u0041\":\"2\"}" = none := by temporalEq
theorem missing : (parse "{\"path\":\"u\",\"module\":\"m\",\"state\":[],\"connections\":{}}" >>=
    readRow) = none := by temporalEq
theorem trailing : parse "[] {}" = none := by temporalEq
theorem repeated : Artifact.decode rows ((artifactRaw "duplicate.json").getD []) = none :=
  by temporalEq
theorem crossed : decide (Artifact.decode rows ((artifactRaw "changed.json").getD []) =
    expectedRows source) = false := by temporalEq
theorem unknown : (parse "{\"pins\":[\"U.1\"],\"net_labels\":[\"n\"],\"id\":\"w\",\"x\":1}" >>=
    wire) = none := by temporalEq
theorem repeatedPin : sameWiring ["n"] ["n"] [("U.1","n"),("U.1","n")] [("U.1","n")] =
    false := by temporalEq
theorem swapped : sameWiring ["a","b"] ["a","b"] [("U.1","b"),("U.2","a")]
    [("U.1","a"),("U.2","b")] = false := by temporalEq

-- Reordering object fields and escaping a key preserve its meaning.
theorem spelling : (parse "{\"pins\":[\"U.1\"],\"net_labels\":[\"n\"],\"\\u0069d\":\"w\"}" >>=
    wire) = some ("w","n",["U.1"]) := by temporalEq

#print axioms duplicate
#print axioms escaped
#print axioms missing
#print axioms trailing
#print axioms repeated
#print axioms crossed
#print axioms unknown
#print axioms repeatedPin
#print axioms swapped
#print axioms spelling
end Rejected
