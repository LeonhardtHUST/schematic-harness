import DiagramProof

open Lean Diagram DiagramProof HDL SV
namespace DiagramAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def allTraces := ∀ (m : Interface) (p : Program), Diagram.control m → ∀ q es,
  Sequential.trace (physical (expected m p)) q es = Sequential.trace (step m p) q es
def anyDiagram := ∀ b, Diagram.Checked b → Diagram.Verified b
def pins := Diagram.extract frozen = some (expected frozen.graph.1 frozen.order)
def checked := Diagram.Checked frozen
def result := Diagram.Verified frozen

run_cmd do
  for (name,target) in [(``Diagram.traces,``allTraces),(``Diagram.verified,``anyDiagram),
      (``schematic,``pins),(``evidence,``checked),(``correct,``result)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    let defn ← getConstInfoDefn target
    unless th.type == defn.value do throwError "wrong target: {name}"

theorem binding : frozen = readDiagramFiles := rfl

#print axioms Diagram.invert
#print axioms Diagram.clear
#print axioms Diagram.rising
#print axioms Diagram.one
#print axioms Diagram.traces
#print axioms Diagram.verified
#print axioms DiagramProof.controls
#print axioms DiagramProof.orderOK
#print axioms DiagramProof.coversOK
#print axioms DiagramProof.schematic
#print axioms DiagramProof.evidence
#print axioms DiagramProof.correct
#print axioms binding
end DiagramAudit
