import PipelineLanes
import TraceCase

open HDL SV PipelineLanes ArtifactCase ArtifactProof Artifact
namespace LaneCase
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def lane (v : Value) : Option (Lane Nat) := do
  if let .num i := v then return (i,none)
  let xs ← obj v ["select","yes","no"]
  let .num k ← xs.lookup "select" | none
  let .num y ← xs.lookup "yes" | none
  let .num n ← xs.lookup "no" | none
  return (n,some (k,y))

def plan (v : Value) : Option Plan := do
  let xs ← obj v ["model","width","lanes"]
  let .num w ← xs.lookup "width" | none
  let lanes ← list (← xs.lookup "lanes")
  return ((← get xs "model",w),← lanes.mapM lane)

-- Pass the original request and the proposed projection across the
-- elaborator boundary together. The kernel checks the decode again.
elab "readLaneRequest" : term => do
  let raw := [← IO.FS.readFile "pipeline.json"]
  let some p := decode plan raw | throwError "Invalid lane request"
  return Lean.toExpr (raw,p)

def request : Temporal.Raw × Plan := readLaneRequest

theorem pins : Pipeline.InterfaceOK request.2.1 (machineOf source) := by
  unfold Pipeline.InterfaceOK
  refine ⟨?_,?_,?_,?_,?_⟩ <;> artifactEq

theorem requestValid : Describes plan request.1 request.2 ∧ valid request.2 = true := by
  constructor
  · apply (Artifact.exactDecode _ _ _).mp
    artifactEq
  · artifactEq

theorem wiring : Matches request.2 (machineOf source).1 (schedule source) := by
  unfold Matches
  refine ⟨?_,?_,?_,?_⟩ <;> artifactEq

theorem correct :
    (∀ q es xs, History source q es xs ↔ xs = Sequential.trace (sample request.2) q es) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ∀ q es, Sequential.trace (Diagram.physical b) q es = Sequential.trace (sample request.2) q es :=
  TraceCase.transport _ (PipelineLanes.traces _ _ _ wiring)

end LaneCase
