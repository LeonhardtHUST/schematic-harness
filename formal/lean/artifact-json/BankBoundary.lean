import DiagramProof

namespace BankBoundary
open Diagram DiagramProof
set_option maxHeartbeats 40000000
set_option maxRecDepth 65536

-- Exercise the last half-populated package on a real, odd-sized board.
private def rs := frozen.graph.1.2.1
private def bank := frozen.sheet.2.2.filter regPart
private def full := rs.length / 2
private def cut := 2 * full
private def check := registers frozen.wires frozen.graph.1.1.1 frozen.graph.1.1.2.2.1

theorem lastChannel :
    (hints.1.1.drop cut).length = 1 ∧ (hints.1.2.drop cut).length = 3 ∧
    check bank (rs.drop cut) (1 + full) =
      some (hints.1.1.drop cut, hints.1.2.drop cut) := ⟨rfl,rfl,rfl⟩

-- Leaving out the last channel cannot yield the checked result, even
-- when all the unused-pin names are left unchanged.
theorem omitted :
    check bank rs 1 ≠ some (hints.1.1.take cut, hints.1.2) := by
  intro h
  have eq := Option.some.inj (channels.symm.trans h)
  exact Nat.succ_ne_self cut (congrArg List.length (congrArg Prod.fst eq))

private def shortened := bank.filter (fun p => chipName p != "U" ++ toString (1 + full))

theorem missingPackage : check shortened rs 1 = none := by
  have h := Bank.join frozen.wires frozen.graph.1.1.1 frozen.graph.1.1.2.2.1
    shortened full (rs.take cut) (rs.drop cut) 1 rfl
  rw [List.take_append_drop] at h
  have last : check shortened (rs.drop cut) (1 + full) = none := rfl
  unfold check at *
  rw [h,last]
  cases registers frozen.wires frozen.graph.1.1.1 frozen.graph.1.1.2.2.1 shortened
    (rs.take cut) 1 <;> rfl

#print axioms DiagramProof.implementation
#print axioms DiagramProof.channels
#print axioms DiagramProof.schematic
#print axioms DiagramProof.correct
#print axioms lastChannel
#print axioms omitted
#print axioms missingPackage
end BankBoundary
