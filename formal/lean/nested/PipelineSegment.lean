import PipelineLatency
import TraceCase

namespace PipelineSegment
open HDL SV Artifact ArtifactCase
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- The same pair of stimuli exposes a misordered slice and an unintended
-- select line. Evaluate the extracted schedule directly, including the mux.
def start : Q := List.replicate 32 false
def held := "data_4"
def changed := "data_5"
def rises (b : Bool) : List Event :=
  List.replicate 4 (some true,true,fun x => x == held || (b && x == changed))
def circuit := step (machineOf source).1 (schedule source)
def run (b : Bool) := Sequential.trace circuit start (rises b)
def observed (b : Bool) := (run b).map (fun v => v.2.get? 1)

theorem pins : Pipeline.InterfaceOK ("tower",8) (machineOf source) := by
  unfold Pipeline.InterfaceOK
  refine ⟨?_,?_,?_,?_,?_⟩ <;> artifactEq

-- Reuse concrete states as hints. Each transition must reduce to the
-- complete next state and output in the kernel before it may be reused.
elab "traceHints" : term => return Lean.toExpr (run false,run true)
def samples : List (Q × Q) × List (Q × Q) := traceHints

theorem traces : run false = samples.1 ∧ run true = samples.2 := by
  constructor <;> unfold run
  all_goals
    iterate 4
      apply TraceCase.advance
      · artifactEq
    rfl

theorem first :
    ((run false).head?.bind fun v => v.1.get? 1) = some false ∧
    ((run true).head?.bind fun v => v.1.get? 1) = some true := by
  rw [traces.1,traces.2]
  constructor <;> artifactEq

theorem hidden :
    ((run false).take 3).map Prod.snd = ((run true).take 3).map Prod.snd := by
  rw [traces.1,traces.2]; artifactEq
theorem quiet : observed false = List.replicate 4 (some false) := by
  unfold observed; rw [traces.1]; artifactEq
theorem active : observed true = List.replicate 3 (some false) ++ [some true] := by
  unfold observed; rw [traces.2]; artifactEq

private theorem mismatch (h : Q → List Event → List (Q × Q) → Prop)
    (tr : ∀ b, h start (rises b) (run b)) : ¬ Pipeline.isolated ("tower",8) h := by
  intro good
  have same : observed false = observed true :=
    good start (rises false) (rises true) _ _ 1 2 "data_6" rfl rfl rfl (tr false) (tr true)
  have impossible := quiet.symm.trans (same.trans active)
  exact (by decide : List.replicate 4 (some false) ≠
    List.replicate 3 (some false) ++ [some true]) impossible

theorem rejected :
    ¬ Pipeline.isolated ("tower",8) (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ¬ Pipeline.isolated ("tower",8) (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es) := by
  obtain ⟨hs,b,eq,board⟩ := TraceCase.transport circuit (fun _ _ => rfl)
  exact ⟨mismatch _ (fun _ => (hs _ _ _).mpr rfl),b,eq,mismatch _ (fun _ => (board _ _).symm)⟩

-- Audit every reported claim, including the first differing state or output.
def pinsTarget : Prop := Pipeline.InterfaceOK ("tower",8) (machineOf source)
def tracesTarget : Prop := run false = samples.1 ∧ run true = samples.2
def firstTarget : Prop :=
    ((run false).head?.bind fun v => v.1.get? 1) = some false ∧
    ((run true).head?.bind fun v => v.1.get? 1) = some true
def hiddenTarget : Prop :=
    ((run false).take 3).map Prod.snd = ((run true).take 3).map Prod.snd
def quietTarget : Prop := observed false = List.replicate 4 (some false)
def activeTarget : Prop := observed true = List.replicate 3 (some false) ++ [some true]
def rejectedTarget : Prop :=
    ¬ Pipeline.isolated ("tower",8) (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ¬ Pipeline.isolated ("tower",8) (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es)

open Lean in
run_cmd do
  for (name,target) in [
      (``pins,``pinsTarget),(``traces,``tracesTarget),
      (``first,``firstTarget),(``hidden,``hiddenTarget),
      (``quiet,``quietTarget),(``active,``activeTarget),
      (``rejected,``rejectedTarget)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    unless th.type == (← getConstInfoDefn target).value do throwError "wrong target: {name}"

#eval IO.println (Lean.toJson ((changed,(SV.observed (machineOf source).1).get? 1),
    [observed false,observed true],held)).compress
#print axioms pins
#print axioms traces
#print axioms first
#print axioms hidden
#print axioms quiet
#print axioms active
#print axioms rejected
end PipelineSegment
