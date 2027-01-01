import DiagramProof

namespace BankAudit
open Diagram DiagramProof HDL
set_option maxHeartbeats 40000000
set_option maxRecDepth 65536

-- The 65th register leaves U33.B idle. Drive its D pin high while
-- retaining all other pins, the graph and the proposed wire table.
private def cross : Names → Names
  | k::v::ks => k :: (if k == "12" && v == "GND" then "VCC" else v) :: cross ks
  | ks => ks

private def changed := (frozen.sheet.2.2.filter regPart).map fun p =>
  if chipName p == "U33" then (p.1,cross p.2.1,p.2.2) else p

theorem spare :
    registers frozen.wires frozen.graph.1.1.1 frozen.graph.1.1.2.2.1
      changed frozen.graph.1.2.1 1 = none := by
  let rs := frozen.graph.1.2.1
  let clk := frozen.graph.1.1.1
  let rst := frozen.graph.1.1.2.2.1
  have h := Bank.join frozen.wires clk rst changed 32 (rs.take 64) (rs.drop 64) 1 rfl
  rw [List.take_append_drop] at h
  have last : registers frozen.wires clk rst changed (rs.drop 64) (1 + 32) = none := rfl
  rw [h,last]
  cases registers frozen.wires clk rst changed (rs.take 64) 1 <;> rfl
end BankAudit

open Lean in
run_cmd do
  let info ← getConstInfo ``DiagramProof.schematic
  unless info.value?.any (fun v => v.getUsedConstants.contains ``DiagramProof.channels) do
    throwError "unreferenced channel proof"

#print axioms Bank.join
#print axioms Bank.halves
#print axioms DiagramProof.channels
#print axioms DiagramProof.schematic
#print axioms BankAudit.spare
