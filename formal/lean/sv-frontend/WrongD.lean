import ReadSV

open SV HDL
namespace WrongD
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- Counterexample for capture at W=3. Only en is high. In the actual
-- candidate _seq0, D for q[2], was mistakenly connected to en.
def b : SV.Bundle := readSVFiles
def s : Values := fun i => i == "en"
def v : Values := fun i => has i ["en","_seq3"]
def w : Values := fun i => has i ["en","_seq3","_seq0"]

theorem witness (m : HDL.Module) (t : Values)
    (data : all (fun i => decide (s i = t i)) (inputs m) = true)
    (satisfied : all (fun e => decide (t e.1 = eval t e.2)) (equations m) = true) :
    Solution m s t :=
  ⟨fun i h => of_decide_eq_true (each data i h),
   fun e h => of_decide_eq_true (each satisfied e h)⟩

theorem rejected : ¬ SV.Verified b := by
  intro h
  have eq := h.2.2.2.2.1
  have diff : v "_seq0" = w "_seq0" := eq.2.2.2.2 s v w
    (witness _ _ rfl rfl) (witness _ _ rfl rfl) "_seq0" (found _ _ rfl)
  contradiction
#print axioms rejected
end WrongD
