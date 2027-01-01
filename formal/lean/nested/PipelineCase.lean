import PipelineLatency
import TraceCase
open HDL SV Pipeline ArtifactCase ArtifactProof Artifact
namespace PipelineCase
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000
def request : Request := readRequest
def expected := contract request

theorem pins : InterfaceOK request (machineOf source) := by
  unfold InterfaceOK
  refine ⟨?_,?_,?_,?_,?_⟩ <;> artifactEq

theorem wiring : Matches expected (machineOf source).1 (schedule source) := by
  unfold Matches
  refine ⟨?_,?_,?_,?_⟩ <;> artifactEq

theorem correct :
    (∀ q es xs, History source q es xs ↔ xs = Sequential.trace (sample expected) q es) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ∀ q es, Sequential.trace (Diagram.physical b) q es = Sequential.trace (sample expected) q es :=
  TraceCase.transport _ (Pipeline.traces _ _ _ wiring)

theorem taps : covered expected expected.taps (delays request) = true := by artifactEq

-- These two properties mention only the requested interface and observable
-- samples. The second one ranges over the circuit recovered from its pins.
theorem outputs :
    responds request (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      responds request (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es) := by
  refine ⟨response _ _ taps _ (fun q es xs => (correct.1 q es xs).mp),?_⟩
  obtain ⟨b,eq,board⟩ := correct.2
  exact ⟨b,eq,response _ _ taps _ (fun q es _ h => h.trans (board q es))⟩

theorem separation :
    isolated request (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      isolated request (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es) := by
  refine ⟨independent _ _ taps _ (fun q es xs => (correct.1 q es xs).mp),?_⟩
  obtain ⟨b,eq,board⟩ := correct.2
  exact ⟨b,eq,independent _ _ taps _ (fun q es _ h => h.trans (board q es))⟩

end PipelineCase
