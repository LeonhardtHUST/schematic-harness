import ScaledCheck
namespace ScaledAudit
open Lean HDL Pins ScaledText
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000
def expected := (bundle frozen).bind String.data = frozen.1.data
run_cmd do
  let .thmInfo th ← getConstInfo ``ScaledText.complete | throwError "expected theorem"
  unless th.type == (← getConstInfoDefn ``expected).value do throwError "wrong target"

theorem binding : frozen = readBundleFiles := rfl
#print axioms Pins.exactText
#print axioms ScaledText.lossless
#print axioms ScaledText.same
#print axioms ScaledText.diagram
#print axioms ScaledText.tokens
#print axioms ScaledText.logic
#print axioms ScaledText.reference
#print axioms ScaledText.aligned
#print axioms ScaledText.checked
#print axioms ScaledText.complete
#print axioms binding
end ScaledAudit
