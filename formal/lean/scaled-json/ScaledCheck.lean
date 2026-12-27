import ScaledParts
namespace ScaledText
open Lean HDL Pins
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

theorem checked : spells (stitch pieces) frozen.1.data = true := by checkEncoding

theorem complete : (bundle frozen).bind String.data = frozen.1.data := by
  rw [same]
  change (stitch decodedParts).bind String.data = _
  rw [aligned]
  exact exactText _ _ checked
end ScaledText
