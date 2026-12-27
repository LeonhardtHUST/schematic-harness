import NestedProof

open HDL SV NestedProof
namespace Bypass
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def changed : Composition.Candidate × Nested.Forest := readNested
def b := changed.1
def input : Values := fun n => n == "data_1"
def target := "hi__a___seq0"

-- All Q bits are zero. The original D depends on lo.b and hi.a, but
-- the candidate drives the high D of hi.a from data_1 on the same edge.
theorem old : run frozen.left input target = false := rfl
theorem rejected : ¬ Nested.Verified b changed.2 := by
  intro h
  have eq := h.2.2.2.2.2.2.2.2.1
  obtain ⟨v,hv⟩ := eq.2.2.2.1 input
  have wire : v target = v "data_1" :=
    hv.2 (target,.ref "data_1") (found _ _ rfl)
  have direct : v "data_1" = true := (hv.1 "data_1" (found _ _ rfl)).symm
  have agree := eq.2.2.2.2 input _ v (total _ _ sourceOrder input) hv target (found _ _ rfl)
  have diff := old.symm.trans (agree.trans (wire.trans direct))
  contradiction
#print axioms rejected
end Bypass
