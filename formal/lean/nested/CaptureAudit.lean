import CaptureCase

open HDL SV Capture ArtifactCase ArtifactProof Artifact CaptureCase Lean
namespace CaptureAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def stepResult := ∀ w m p, Matches w m p → ∀ q e, step m p q e = sample w q e
def projection := request.1 = layout.moduleName ∧ InterfaceOK layout (machineOf source)
def checked := Matches layout (machineOf source).1 (schedule source)
def result :=
    (∀ q es xs, History source q es xs ↔ xs = Sequential.trace (sample layout) q es) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ∀ q es, Sequential.trace (Diagram.physical b) q es = Sequential.trace (sample layout) q es
def observation :=
    responds layout (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      responds layout (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es)
def lanes :=
    isolated layout (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      isolated layout (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es)

def positioned := ∀ (rs : List Reg) (x : String) (s : Values) (q : Q),
  (Pipeline.locate x rs).read q s = seed s rs q x
def fullTrace := ∀ a m p, Matches a m p → ∀ q es,
  Sequential.trace (step m p) q es = Sequential.trace (sample a) q es
def responseRule := ∀ (a : Layout)
    (history : Q → List Event → List (Q × Q) → Prop),
  (∀ q es xs, history q es xs → xs = Sequential.trace (sample a) q es) → responds a history
def independenceRule := ∀ (a : Layout)
    (history : Q → List Event → List (Q × Q) → Prop),
  (∀ q es xs, history q es xs → xs = Sequential.trace (sample a) q es) → isolated a history
def bound := request = readRequest ∧ layout = ⟨request.2,request.1 == "edge_capture"⟩

theorem binding : request = readRequest ∧ layout = ⟨request.2,request.1 == "edge_capture"⟩ := ⟨rfl,rfl⟩

run_cmd do
  for (name,target) in [
      (``Pipeline.seeded,``positioned),(``Capture.one,``stepResult),(``Capture.traces,``fullTrace),
      (``pins,``projection),(``wiring,``checked),(``CaptureCase.correct,``result),
      (``Capture.response,``responseRule),(``CaptureCase.outputs,``observation),
      (``Capture.independent,``independenceRule),(``CaptureCase.separation,``lanes),
      (``binding,``bound)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    unless th.type == (← getConstInfoDefn target).value do throwError "wrong target: {name}"

#print axioms Pipeline.seeded
#print axioms Capture.one
#print axioms Capture.traces
#print axioms CaptureCase.pins
#print axioms CaptureCase.wiring
#print axioms CaptureCase.correct
#print axioms Capture.response
#print axioms CaptureCase.outputs
#print axioms Capture.independent
#print axioms CaptureCase.separation
#print axioms binding
end CaptureAudit
