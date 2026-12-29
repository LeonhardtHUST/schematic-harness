import ScaledJSON
namespace ScaledText
open Lean HDL Pins
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- Give the kernel one field to reduce. Comparing equal projections can
-- trigger conversion of the entire nested pair before the projections.
theorem diagram : decodedParts.1 = pieces.1 := by
  change blocks 512 (graph frozen.2.1.1) = _
  checkEncoding
theorem tokens : decodedParts.2.1 = pieces.2.1 := by
  change blocks 512 (strings frozen.2.2.1.2.1) = _
  checkEncoding
theorem logic : decodedParts.2.2.1 = pieces.2.2.1 := by
  change blocks 512 (graph (decoded frozen.2.2.1)) = _
  first | exact diagram | checkEncoding
theorem reference : decodedParts.2.2.2 = pieces.2.2.2 := by
  change blocks 512 ((frozen.2.2.2.map artifact).getD ["null"]) = _
  checkEncoding

theorem aligned : decodedParts = pieces :=
  Prod.ext diagram (Prod.ext tokens (Prod.ext logic reference))
end ScaledText
