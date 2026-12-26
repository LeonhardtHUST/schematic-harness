import ReadSV

open SV
namespace WrongInterface
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000
set_option synthInstance.maxSize 20000
def b : Bundle := readSVFiles
theorem mismatch : (parsed b).1 ≠ (graph b).1 := by decide
theorem rejected : ¬ Verified b := fun h => mismatch h.2.1
#print axioms rejected
end WrongInterface
