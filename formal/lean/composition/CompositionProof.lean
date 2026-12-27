import ReadComposition

open HDL SV Composition
namespace CompositionProof
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def frozen : Candidate := readComposition
def d := frozen.parsed
def m := expand d
theorem scan : lex fuel frozen.source = some (frozen.tokens.map ascii) := rfl
theorem parse : (design frozen.top frozen.params).run frozen.tokens = some (d,[]) := rfl
theorem paths : distinct (d.parts.map Part.name) = true := rfl
theorem control : align d = true := rfl
theorem separate : separated d = true := rfl
theorem interfaceEq : m.1 = frozen.graph.1 := rfl
theorem moduleEq : m.2.1 = frozen.graph.2.1 := rfl
theorem portsEq : m.2.2.1 = frozen.graph.2.2.1 := rfl
theorem covered : covers m.1 m.2 = true := rfl
theorem sourceOrder : certified m.2 frozen.left = true := rfl
theorem graphOrder : certified frozen.graph.2 frozen.right = true := rfl
theorem agreement : all (outputsMatch (inputs m.2) frozen.left frozen.right)
    (outputs m.2) = true := rfl
theorem equalData : same m.2 frozen.graph.2 frozen.left frozen.right = true := by
  unfold same
  rw [sourceOrder,graphOrder,agreement]
  rfl

theorem evidence : Composition.Checked frozen :=
  ⟨scan,parse,paths,control,separate,interfaceEq,moduleEq,portsEq,covered,equalData⟩

theorem correct : Composition.Verified frozen := Composition.verified _ evidence
end CompositionProof
