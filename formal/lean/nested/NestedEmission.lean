import NestedProof
open HDL SV Composition NestedProof

namespace NestedEmission
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def output : Emission := readEmission
theorem scan : lex fuel output.raw = some (output.tokens.map ascii) := rfl
theorem parse : (SV.parser (true,[]) fuel).run output.tokens = some (output.flat,[]) := rfl
theorem name : output.flat.2.1 = frozen.graph.2.1 := rfl
theorem ports : inputs output.flat.2 = inputs frozen.graph.2 := rfl
theorem ordered : certified output.flat.2 output.program = true := rfl
theorem agrees : Aligned frozen.graph.1 output.flat.1 frozen.right output.program :=
  ⟨rfl,rfl,rfl,rfl,rfl,rfl⟩
theorem evidence : OutputChecked frozen output := ⟨scan,parse,name,ports,ordered,agrees⟩
theorem correct : Nested.Emitted frozen t output := Nested.emits _ _ _ NestedProof.correct evidence
end NestedEmission
