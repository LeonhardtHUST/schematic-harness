import PipelineLatency
import TraceCase

namespace PipelineCrossed
open HDL SV Artifact ArtifactCase
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- The two eight-stage banks have the same width. Swapping their inputs
-- preserves both the shape and the validity of the extracted board.
def fault : Pipeline.Spec :=
  let a := Pipeline.chain 0 1 1 "flag"
  let b := Pipeline.chain 1 4 8 "aux" true
  let c := Pipeline.chain 33 4 8 "data"
  ⟨a.feedback ++ b.feedback ++ c.feedback, a.taps ++ b.taps ++ c.taps⟩

theorem pins : Pipeline.InterfaceOK ("panel",4) (machineOf source) := by
  unfold Pipeline.InterfaceOK
  refine ⟨?_,?_,?_,?_,?_⟩ <;> artifactEq

theorem wiring : Pipeline.Matches fault (machineOf source).1 (schedule source) := by
  unfold Pipeline.Matches
  refine ⟨?_,?_,?_,?_⟩ <;> artifactEq

def start : Q := List.replicate 65 false
def changed := "aux_0"
def index := 1
def rises (b : Bool) : List Event := List.replicate 8 (some true,true,fun x => b && x == changed)
def run (b : Bool) := Sequential.trace (Pipeline.sample fault) start (rises b)
def observed (b : Bool) := (run b).map (fun v => v.2.get? index)

elab "panelHints" : term => return Lean.toExpr (run false,run true)
def samples : List (Q × Q) × List (Q × Q) := panelHints

theorem traces : run false = samples.1 ∧ run true = samples.2 := by
  constructor <;> unfold run
  all_goals
    iterate 8
      apply TraceCase.advance
      · artifactEq
    rfl

theorem first :
    ((run false).head?.bind fun v => v.1.get? 1) = some false ∧
    ((run true).head?.bind fun v => v.1.get? 1) = some true := by
  rw [traces.1,traces.2]
  constructor <;> artifactEq

theorem hidden :
    ((run false).take 7).map Prod.snd = ((run true).take 7).map Prod.snd := by
  rw [traces.1,traces.2]; artifactEq

theorem quiet : observed false = List.replicate 8 (some false) := by
  unfold observed; rw [traces.1]; artifactEq
theorem active : observed true = List.replicate 7 (some false) ++ [some true] := by
  unfold observed; rw [traces.2]; artifactEq

private theorem mismatch (h : Q → List Event → List (Q × Q) → Prop)
    (tr : ∀ b, h start (rises b) (run b)) : ¬ Pipeline.isolated ("panel",4) h := by
  intro good
  have same : observed false = observed true :=
    good start (rises false) (rises true) _ _ index 3 "data_3" rfl rfl rfl (tr false) (tr true)
  have impossible := quiet.symm.trans (same.trans active)
  exact (by decide : List.replicate 8 (some false) ≠
    List.replicate 7 (some false) ++ [some true]) impossible

theorem rejected :
    ¬ Pipeline.isolated ("panel",4) (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ¬ Pipeline.isolated ("panel",4) (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es) := by
  obtain ⟨hs,b,eq,board⟩ := TraceCase.transport _ (Pipeline.traces _ _ _ wiring)
  exact ⟨mismatch _ (fun _ => (hs _ _ _).mpr rfl),b,eq,mismatch _ (fun _ => (board _ _).symm)⟩

-- Audit every reported claim, including the first differing state or output.
def pinsTarget : Prop := Pipeline.InterfaceOK ("panel",4) (machineOf source)
def wiringTarget : Prop := Pipeline.Matches fault (machineOf source).1 (schedule source)
def tracesTarget : Prop := run false = samples.1 ∧ run true = samples.2
def firstTarget : Prop :=
    ((run false).head?.bind fun v => v.1.get? 1) = some false ∧
    ((run true).head?.bind fun v => v.1.get? 1) = some true
def hiddenTarget : Prop :=
    ((run false).take 7).map Prod.snd = ((run true).take 7).map Prod.snd
def quietTarget : Prop := observed false = List.replicate 8 (some false)
def activeTarget : Prop := observed true = List.replicate 7 (some false) ++ [some true]
def rejectedTarget : Prop :=
    ¬ Pipeline.isolated ("panel",4) (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ¬ Pipeline.isolated ("panel",4) (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es)

open Lean in
run_cmd do
  for (name,target) in [
      (``pins,``pinsTarget),(``wiring,``wiringTarget),
      (``traces,``tracesTarget),(``first,``firstTarget),(``hidden,``hiddenTarget),
      (``quiet,``quietTarget),(``active,``activeTarget),
      (``rejected,``rejectedTarget)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    unless th.type == (← getConstInfoDefn target).value do throwError "wrong target: {name}"

#eval IO.println (Lean.toJson ((changed,(SV.observed (machineOf source).1).get? index),
    [observed false,observed true])).compress
#print axioms pins
#print axioms wiring
#print axioms traces
#print axioms first
#print axioms hidden
#print axioms quiet
#print axioms active
#print axioms rejected
end PipelineCrossed
