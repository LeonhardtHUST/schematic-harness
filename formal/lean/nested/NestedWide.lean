import NestedSyntax
import NestedLookup
import IndexedOutputs
import ConeSchedule

open HDL SV Composition Nested
namespace NestedProof
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- Check the expanded machine once before reusing its literal fields.
theorem expanded : expand d = m := by
  rw [NestedFast.expandEq]
  temporalEq
theorem paths : distinct ((banks t).map Bank.path) = true := by temporalEq
theorem control : all (fun i => decide (i.ctrl = d.ctl)) (banks t) = true := by temporalEq
theorem separate : Nested.separated (banks t) = true := by
  unfold Nested.separated
  rw [← NestedFast.sepEq Bank.path keys,← NestedFast.scopesEq]
  temporalEq
theorem recursiveEq : Mirrors t d := by
  unfold Mirrors regs
  rw [← NestedFast.netlistEq,← NestedFast.driversEq,← NestedFast.regsEq,← NestedFast.scopesEq]
  constructor <;> temporalEq
theorem interfaceEq : m.1 = frozen.graph.1 := by temporalEq
theorem moduleEq : m.2.1 = frozen.graph.2.1 := by temporalEq
theorem portsEq : m.2.2.1 = frozen.graph.2.2.1 := by temporalEq
theorem covered : covers m.1 m.2 = true := by
  unfold covers
  rw [interfaceEq,← Scaled.inclusion Scaled.code,← Scaled.inclusion Scaled.code]
  temporalEq

private theorem joinChecks {a b : Bool} (x : a = true) (y : b = true) :
    (a && b) = true := by rw [x,y]; rfl

-- Nested instances interleave state wires and outputs. Validate the full
-- schedule in independent kernel steps, with no change in the obligations.
theorem sourceOrder : certified m.2 frozen.left = true := by
  rw [← Scaled.scheduling,Scaled.scheduled]
  iterate 5
    apply joinChecks
    · artifactEq
  artifactEq
theorem graphOrder : certified frozen.graph.2 frozen.right = true := by
  rw [← Scaled.scheduling]
  apply Scaled.readyEq
  temporalEq
theorem agreement : all (outputsMatch (inputs m.2) frozen.left frozen.right)
    (outputs m.2) = true := by
  rw [← Scaled.indexedOutputs]
  temporalEq
theorem equalData : same m.2 frozen.graph.2 frozen.left frozen.right = true := by
  have ins : inputs m.2 = inputs frozen.graph.2 := by unfold inputs; rw [portsEq]
  have outs : outputs m.2 = outputs frozen.graph.2 := by unfold outputs; rw [portsEq]
  unfold same
  rw [sourceOrder,graphOrder,agreement,ins,outs,← Scaled.sets Scaled.code,← Scaled.sets Scaled.code]
  temporalEq

private def AlignedWith (machine : Machine) (c : Candidate) :=
  machine.1 = c.graph.1 ∧ machine.2.1 = c.graph.2.1 ∧
  machine.2.2.1 = c.graph.2.2.1 ∧ covers machine.1 machine.2 = true ∧
  same machine.2 c.graph.2 c.left c.right = true

private theorem aligned : AlignedWith (expand d) frozen := by
  rw [expanded]
  exact ⟨interfaceEq,moduleEq,portsEq,covered,equalData⟩

theorem evidence : Nested.Checked frozen t :=
  ⟨scan,parse,paths,control,separate,recursiveEq,aligned⟩

theorem correct : Nested.Verified frozen t := Nested.verified _ _ evidence
end NestedProof
