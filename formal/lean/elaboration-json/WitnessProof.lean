import CheckDesign
import Witness
import ReadTemporal

open Hierarchy.Design
namespace WitnessProof

set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def layout (a : Input) : Witness.Layout :=
  (raw a,config a,tokens a,flat a,scalar a)

def Verified (a : Input) : Prop :=
  Witness.Describes a.1.1 (layout a) ∧
  Witness.Represents a.1.2 (HDL.decoded (candidate a)) ∧ Hierarchy.Design.Verified a

theorem witness : Witness.decode frozen.1.1 = some (layout frozen) := by temporalEq
theorem logic : Witness.graph frozen.1.2 = some (HDL.decoded (candidate frozen)) := by temporalEq

theorem correct : Verified frozen :=
  ⟨(Witness.exactDecode _ _).mp witness,(Witness.exactGraph _ _).mp logic,verified⟩

end WitnessProof
