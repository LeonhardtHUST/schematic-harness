import ConeInputs
namespace ConeCircuit
open HDL Scaled ConeInputs
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def cones : Cones := readCones
theorem evidence : matchesOn frozen cones = true := by kernelBool
theorem correct : VerifiedOn frozen cones := Scaled.verified _ _ ConeInputs.base evidence
end ConeCircuit
