import ConeText
namespace ConeText
open ConeInputs
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

theorem firstNodes : Phase 5 := advance 5 (by kernelEq) (by kernelEq) middleNodes
theorem refPorts : Phase 4 := advance 4 (by kernelEq) (by kernelEq) firstNodes
theorem refTokens : Phase 3 := advance 3 (by kernelEq) (by kernelEq) refPorts
end ConeText
