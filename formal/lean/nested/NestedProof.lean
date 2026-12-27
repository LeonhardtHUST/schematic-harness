import ReadNested

open HDL SV Composition Nested
namespace NestedProof
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def files : Candidate × Forest := readNested
def frozen := files.1
def t := files.2
def d := frozen.parsed
def m := expand d
theorem scan : lex fuel frozen.source = some (frozen.tokens.map ascii) := rfl
theorem parse : (Nested.parse frozen.top frozen.params).run frozen.tokens = some ((d,t),[]) := rfl
theorem paths : distinct ((banks t).map Bank.path) = true := rfl
theorem control : all (fun i => decide (i.ctrl = d.ctl)) (banks t) = true := rfl
theorem separate : Nested.separated (banks t) = true := rfl
theorem recursiveEq : Mirrors t d := ⟨rfl,rfl⟩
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

theorem evidence : Nested.Checked frozen t :=
  ⟨scan,parse,paths,control,separate,recursiveEq,interfaceEq,moduleEq,portsEq,covered,equalData⟩

theorem correct : Nested.Verified frozen t := Nested.verified _ _ evidence
end NestedProof
