import ScaledJSON
namespace ScaledText
open Lean HDL Pins
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

theorem diagram : decodedParts.1 = pieces.1 := by checkEncoding
theorem tokens : decodedParts.2.1 = pieces.2.1 := by checkEncoding
theorem logic : decodedParts.2.2.1 = pieces.2.2.1 := by
  first | exact diagram | checkEncoding
theorem reference : decodedParts.2.2.2 = pieces.2.2.2 := by checkEncoding

theorem aligned : decodedParts = pieces :=
  Prod.ext diagram (Prod.ext tokens (Prod.ext logic reference))
end ScaledText
