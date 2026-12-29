import ConeExportText
import ConePins

namespace ConeText
open Lean HDL Pins ConeInputs ConeCircuit ConeBoard
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

theorem diagramField : Field 0 := by unfold Field; kernelEq
theorem diagramText : Phase 0 := advance 0 diagramField (by kernelEq) actualTokens
theorem canonical : (bundle frozen).bind String.data = frozen.1.data := by
  rw [same _ spec ConeInputs.present]
  exact Eq.trans diagramText (by kernelEq)

def expected := (bundle frozen).bind String.data = frozen.1.data ∧
  frozen.2.2.2 = some spec ∧ ConePins.Bound board frozen cones

theorem joint : (bundle frozen).bind String.data = frozen.1.data ∧
    frozen.2.2.2 = some spec ∧ ConePins.Bound board frozen cones :=
  ⟨canonical,ConeInputs.present,ConePins.correct⟩

run_cmd do
  let .thmInfo th ← getConstInfo ``ConeText.joint | throwError "expected theorem"
  unless th.type == (← getConstInfoDefn ``expected).value do throwError "wrong target"

theorem binding : frozen = readBundleFiles ∧ board = readRows ∧ cones = readCones := ⟨rfl,rfl,rfl⟩
#print axioms ConeText.same
#print axioms ConeText.step
#print axioms ConeText.canonical
#print axioms ConeText.joint
#print axioms ConeText.binding
end ConeText
