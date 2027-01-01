import ArtifactSections
namespace Wide
open Artifact HDL Temporal
set_option maxHeartbeats 40000000
set_option maxRecDepth 65536

theorem scanned : doc.1.mapM (fun s => Artifact.scan fuel s.data []) = some sections.2.1 := by
  iterate 14
    apply Chunks.block 512
    · artifactEq
  artifactEq

theorem scan : Artifact.tokens doc.1 = some doc.2.1 := by
  rw [Artifact.tokens, scanned]
  temporalEq
end Wide
