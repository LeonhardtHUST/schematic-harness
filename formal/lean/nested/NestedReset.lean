import NestedProof

open HDL SV NestedProof
namespace NestedReset
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def changed : Composition.Candidate × Nested.Forest := readNested
def lastReset (i : Interface) := i.2.1.reverse.head?.map (fun r => r.2.2)

-- Keep the parsed HDL fixed. The last bit belongs to a default-width
-- sibling below the outer parameter override.
theorem rejected : ¬ Nested.Verified changed.1 changed.2 := by
  intro h
  have eq := h.2.2.2.2.2.1
  have parsed : changed.1.parsed = d := by temporalEq
  rw [parsed,expanded] at eq
  have a : lastReset m.1 = some false := by temporalEq
  have b : lastReset changed.1.graph.1 = some true := by temporalEq
  rw [eq,b] at a
  contradiction

#print axioms rejected
end NestedReset
