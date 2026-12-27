import ReadTemporal
open Temporal
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- This negative control bypasses JS preflight and Lean.Json entirely.
def bad : Raw × Raw := rawTemporalFiles
theorem rejected : decode bad.1 bad.2 = none := by temporalEq
#print axioms rejected
