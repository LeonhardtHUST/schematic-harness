import ReadArtifact

namespace UserCircuit
open HDL
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def frozen : Bundle := readBundleFiles
theorem evidence : verify frozen = true := by decide
theorem correct : Verified frozen := verified frozen evidence
end UserCircuit
