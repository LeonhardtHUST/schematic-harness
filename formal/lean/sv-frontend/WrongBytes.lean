import ReadSV

open SV HDL
namespace WrongBytes
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000
def b : SV.Bundle := readSVFiles

-- The file starts with "modulf" while the stale hints say "module".
-- The rest of the grammar, register binding and IR are unchanged.
def spelling := (ascii "modulf") :: (((tokens b).drop 1).map ascii)
theorem changed : lex fuel (raw b) = some spelling := rfl

theorem rejected : ¬ SV.Verified b := by
  intro h
  have eq := HDL.unique (accepted _ _ _ changed) h.1.1
  contradiction
#print axioms rejected
end WrongBytes
