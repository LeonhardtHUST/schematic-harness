import ConeAudit
open Lean HDL Scaled ConeInputs

namespace ConeCircuit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

theorem complete : Verified frozen := full _ _ correct (by kernelBool)
def expectedFull := Verified frozen
run_cmd do
  let .thmInfo th ← getConstInfo ``ConeCircuit.complete | throwError "expected theorem"
  let target ← getConstInfoDefn ``expectedFull
  unless th.type == target.value do throwError "wrong target: ConeCircuit.complete"

#print axioms ConeCircuit.complete
end ConeCircuit
