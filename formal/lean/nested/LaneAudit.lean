import LaneCase

open HDL SV PipelineLanes ArtifactCase ArtifactProof Artifact LaneCase Lean
namespace LaneAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def positioned := ∀ (rs : List Reg) (x : String) (s : Values) (q : Q),
  (Pipeline.locate x rs).read q s = seed s rs q x
def stepResult := ∀ a m p, Matches a m p → ∀ q e, step m p q e = sample a q e
def fullTrace := ∀ a m p, Matches a m p → ∀ q es,
  Sequential.trace (step m p) q es = Sequential.trace (sample a) q es
def projection := Pipeline.InterfaceOK request.2.1 (machineOf source)
def intent := Describes plan request.1 request.2 ∧ valid request.2 = true
def checked := Matches request.2 (machineOf source).1 (schedule source)
def result :=
    (∀ q es xs, History source q es xs ↔ xs = Sequential.trace (sample request.2) q es) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ∀ q es, Sequential.trace (Diagram.physical b) q es = Sequential.trace (sample request.2) q es
def bound := request = readLaneRequest

theorem binding : request = readLaneRequest := rfl

run_cmd do
  for (name,target) in [
      (``Pipeline.seeded,``positioned),(``PipelineLanes.one,``stepResult),(``PipelineLanes.traces,``fullTrace),
      (``pins,``projection),(``requestValid,``intent),(``wiring,``checked),
      (``LaneCase.correct,``result),(``binding,``bound)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    unless th.type == (← getConstInfoDefn target).value do throwError "wrong target: {name}"

#print axioms Pipeline.seeded
#print axioms PipelineLanes.one
#print axioms PipelineLanes.traces
#print axioms LaneCase.pins
#print axioms LaneCase.requestValid
#print axioms LaneCase.wiring
#print axioms LaneCase.correct
#print axioms binding
end LaneAudit
