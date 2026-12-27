import ReadDiagram

open Diagram HDL SV
namespace DiagramProof
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def frozen : Candidate := readDiagramFiles
theorem controls : Diagram.control frozen.graph.1 := ⟨rfl,rfl,rfl⟩
theorem orderOK : certified frozen.graph.2 frozen.order = true := rfl
theorem coversOK : covers frozen.graph.1 frozen.graph.2 = true := rfl
theorem schematic : Diagram.extract frozen = some (expected frozen.graph.1 frozen.order) := rfl

theorem evidence : Diagram.Checked frozen := ⟨controls,orderOK,coversOK,schematic⟩
theorem correct : Diagram.Verified frozen := Diagram.verified _ evidence
end DiagramProof
