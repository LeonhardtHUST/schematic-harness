import PipelineCase

open HDL SV Pipeline ArtifactCase ArtifactProof Artifact PipelineCase Lean
namespace PipelineAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def stepResult := ∀ a m p, Matches a m p → ∀ q e, step m p q e = sample a q e
def projection := InterfaceOK request (machineOf source)
def checked := Matches expected (machineOf source).1 (schedule source)
def result :=
    (∀ q es xs, History source q es xs ↔ xs = Sequential.trace (sample expected) q es) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ∀ q es, Sequential.trace (Diagram.physical b) q es = Sequential.trace (sample expected) q es

def observation :=
    responds request (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      responds request (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es)

def lanes :=
    isolated request (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      isolated request (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es)

def positioned := ∀ (rs : List Reg) (x : String) (s : Values) (q : Q),
  (Pipeline.locate x rs).read q s = seed s rs q x
def fullTrace := ∀ a m p, Matches a m p → ∀ q es,
  Sequential.trace (step m p) q es = Sequential.trace (sample a) q es
def responseRule := ∀ (p : Request) (a : Spec), covered a a.taps (delays p) = true →
  ∀ (history : Q → List Event → List (Q × Q) → Prop),
  (∀ q es xs, history q es xs → xs = Sequential.trace (sample a) q es) → responds p history
def tapCheck := covered expected expected.taps (delays request) = true
def independenceRule := ∀ (p : Request) (a : Spec), covered a a.taps (delays p) = true →
  ∀ (history : Q → List Event → List (Q × Q) → Prop),
  (∀ q es xs, history q es xs → xs = Sequential.trace (sample a) q es) → isolated p history
def bound := request = readRequest ∧ expected = contract request

theorem binding : request = readRequest ∧ expected = contract request := ⟨rfl,rfl⟩

run_cmd do
  for (name,target) in [
      (``Pipeline.seeded,``positioned),(``Pipeline.one,``stepResult),(``Pipeline.traces,``fullTrace),
      (``pins,``projection),(``wiring,``checked),(``PipelineCase.correct,``result),
      (``Pipeline.response,``responseRule),(``PipelineCase.taps,``tapCheck),
      (``PipelineCase.outputs,``observation),(``Pipeline.independent,``independenceRule),
      (``PipelineCase.separation,``lanes),(``binding,``bound)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    unless th.type == (← getConstInfoDefn target).value do throwError "wrong target: {name}"

#print axioms Pipeline.seeded
#print axioms Pipeline.one
#print axioms Pipeline.traces
#print axioms PipelineCase.pins
#print axioms PipelineCase.wiring
#print axioms PipelineCase.correct
#print axioms Pipeline.response
#print axioms PipelineCase.taps
#print axioms PipelineCase.outputs
#print axioms Pipeline.independent
#print axioms PipelineCase.separation
#print axioms binding
end PipelineAudit
