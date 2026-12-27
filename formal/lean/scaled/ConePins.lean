import ConeBoard
import ConeAudit

namespace ConePins
open Lean HDL Scaled ConeInputs ConeCircuit ConeBoard Pins
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- Transfer just the selected observations. Pins.solutions applies to
-- every valuation and the original extraction, including aliases.
theorem physical (rows : Rows) (cs : Cones) (g a : HDL.Module) (h : Pins.checked rows g = true)
    (eq : SameOn cs g a) : ∃ m, extract rows = some m ∧ SameOn cs m a := by
  unfold Pins.checked at h
  cases bind : extract rows with
  | none => rw [bind] at h; contradiction
  | some m =>
    rw [bind] at h
    have ports := of_decide_eq_true (both (both h).2).1
    have ins : inputs m = inputs g := by unfold inputs; rw [ports]
    have outs : outputs m = outputs g := by unfold outputs; rw [ports]
    refine ⟨m,rfl,ins.symm ▸ eq.1,outs.symm ▸ eq.2.1,outs.symm ▸ eq.2.2.1,?_,eq.2.2.2.2.1,?_⟩
    · intro s
      obtain ⟨v,hv⟩ := eq.2.2.2.1 s
      exact ⟨v,(solutions _ _ h s v).mpr hv⟩
    · intro s v w hv hw
      exact eq.2.2.2.2.2 s v w ((solutions _ _ h s v).mp hv) hw

def Bound (w : String × Rows) (b : Bundle) (cs : Cones) :=
  (table w.2).bind String.data = w.1.data ∧ VerifiedOn b cs ∧
    ∃ m, extract w.2 = some m ∧ SameOn cs m (source b.2.2.1)

theorem correct : Bound board frozen cones :=
  ⟨exactText _ _ textual, ConeCircuit.correct,
    physical _ _ _ _ wiring ConeCircuit.correct.2.1⟩

def expected := Bound board frozen cones
run_cmd do
  let .thmInfo th ← getConstInfo ``ConePins.correct | throwError "expected theorem"
  let target ← getConstInfoDefn ``expected
  unless th.type == target.value do throwError "wrong target: ConePins.correct"

theorem binding : board = readRows := rfl
#print axioms ConeBoard.checkEq
#print axioms ConePins.correct
#print axioms ConePins.binding
end ConePins
