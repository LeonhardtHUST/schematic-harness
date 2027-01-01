import Capture
import TraceCase

open HDL SV Capture ArtifactCase ArtifactProof Artifact
namespace CaptureCase
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def request : Pipeline.Request := readRequest
def layout : Capture.Layout := ⟨request.2,request.1 == "edge_capture"⟩

theorem pins : request.1 = layout.moduleName ∧ InterfaceOK layout (machineOf source) := by
  unfold InterfaceOK
  refine ⟨?_,?_,?_,?_,?_⟩ <;> artifactEq

theorem wiring : Matches layout (machineOf source).1 (schedule source) := by
  unfold Matches
  refine ⟨?_,?_,?_,?_⟩ <;> artifactEq

theorem correct :
    (∀ q es xs, History source q es xs ↔ xs = Sequential.trace (sample layout) q es) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ∀ q es, Sequential.trace (Diagram.physical b) q es = Sequential.trace (sample layout) q es :=
  TraceCase.transport _ (Capture.traces _ _ _ wiring)

theorem outputs :
    responds layout (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      responds layout (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es) := by
  refine ⟨response _ _ (fun q es xs => (correct.1 q es xs).mp),?_⟩
  obtain ⟨b,eq,board⟩ := correct.2
  exact ⟨b,eq,response _ _ (fun q es _ h => h.trans (board q es))⟩

theorem separation :
    isolated layout (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      isolated layout (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es) := by
  refine ⟨independent _ _ (fun q es xs => (correct.1 q es xs).mp),?_⟩
  obtain ⟨b,eq,board⟩ := correct.2
  exact ⟨b,eq,independent _ _ (fun q es _ h => h.trans (board q es))⟩
end CaptureCase
