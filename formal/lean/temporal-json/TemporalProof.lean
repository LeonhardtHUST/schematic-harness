import ReadTemporal

namespace TemporalProof
open Temporal
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def frozen := readTemporalFiles

theorem tokens : lexJSON frozen.ir = some frozen.tokens := by temporalEq
theorem config : lexJSON frozen.params = some frozen.pt := by temporalEq
theorem params : finish parameters frozen.pt = some frozen.bindings := by temporalEq
theorem ir : finish (machine frozen.bindings) frozen.tokens = some (frozen.vector,frozen.graph) := by temporalEq

theorem evidence : Decodes frozen.ir frozen.params frozen.vector frozen.graph :=
  ⟨frozen.pt,frozen.tokens,frozen.bindings,config,(done _ _ _).mp params,tokens,(done _ _ _).mp ir⟩

theorem correct : decode frozen.ir frozen.params = some (frozen.vector,frozen.graph) :=
  (exactDecode _ _ _ _).mpr evidence
end TemporalProof
