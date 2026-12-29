import ConeRefText
namespace ConeText
open ConeInputs
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- Check each long field separately from the suffix join to release the
-- kernel's normalization cache between the two reductions.
abbrev Field (k : Nat) :=
  ((ps k).headD []).bind String.data = ((hs k).headD default).1.data

theorem graphField : Field 2 := by unfold Field; kernelEq
theorem actualGraph : Phase 2 := advance 2 graphField (by kernelEq) refTokens
theorem tokenField : Field 1 := by unfold Field; kernelEq
theorem actualTokens : Phase 1 := advance 1 tokenField (by kernelEq) actualGraph
end ConeText
