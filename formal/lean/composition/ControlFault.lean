import ReadComposition

open Composition
namespace ControlFault
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000
set_option synthInstance.maxSize 20000

def b : Candidate := readComposition
theorem mismatch : (expand b.parsed).1 ≠ b.graph.1 := by decide
theorem rejected : ¬ Composition.Verified b := fun h => mismatch h.2.2.2.2.1
#print axioms rejected
end ControlFault
