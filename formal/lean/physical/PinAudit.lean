import PinProof
namespace Pins
open Lean HDL UserCircuit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def expected := Bound board frozen
run_cmd do
  let .thmInfo th ← getConstInfo ``bound | throwError "expected theorem"
  let target ← getConstInfoDefn ``expected
  unless th.type == target.value do throwError "wrong physical theorem"

theorem binding : board = readRows ∧ frozen = readBundleFiles := ⟨rfl,rfl⟩
#print axioms exactText
#print axioms solutions
#print axioms physical
#print axioms json
#print axioms wiring
#print axioms bound
#print axioms binding
end Pins
