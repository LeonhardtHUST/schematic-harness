import ArtifactBoard
open Diagram HDL SV Lean
namespace DiagramProof
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def targets := (frozen.sheet.2.1.filter (fun p => p.2.1)).map (fun p => (p.1,p.2.2))

theorem implementation :
    frozen.order.mapM (driver frozen.wires (hints.1.1.map Prod.snd ++ targets) hints.2.1.join) =
      some frozen.order := by
  iterate 7
    apply Chunks.block 24
    · artifactEq
  artifactEq
end DiagramProof
