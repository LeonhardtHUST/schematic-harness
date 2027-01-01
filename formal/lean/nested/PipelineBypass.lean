import ArtifactProof
import PipelineLatency

namespace PipelineBypass
open HDL SV Artifact ArtifactCase
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- A complete, internally consistent board was regenerated from the faulty
-- HDL. Output pins alone do not reveal the fault on this first rising edge.
def start : Q := List.replicate 32 false
def rise : Event := (some true,true,fun x => x == "data_3")
def circuit := step (machineOf source).1 (schedule source)
def reference := Pipeline.sample (Pipeline.rack 4)
def bit (f : Q → Event → Q × Q) := (f start rise).1.get? 16

-- Reuse the positional proof for the faulty machine, then evaluate
-- the small independent recurrence instead of unfolding the whole graph.
def fault : Pipeline.Spec :=
  let first := Pipeline.chain 0 4 4 "data"
  let last := Pipeline.chain 16 4 4 "data"
  ⟨first.feedback ++ last.feedback,last.taps⟩

theorem pins : Pipeline.InterfaceOK ("rack",4) (machineOf source) := by
  unfold Pipeline.InterfaceOK
  refine ⟨?_,?_,?_,?_,?_⟩ <;> artifactEq

theorem wiring : Pipeline.Matches fault (machineOf source).1 (schedule source) := by
  unfold Pipeline.Matches
  refine ⟨?_,?_,?_,?_⟩ <;> artifactEq

theorem firstStep : circuit start rise = Pipeline.sample fault start rise :=
  Pipeline.one _ _ _ wiring _ _

def observedFirst (f : Q → Event → Q × Q) := (f start rise).2

private theorem a0 : observedFirst (Pipeline.sample fault) = [false,false,false,false] := by artifactEq
private theorem b0 : observedFirst reference = [false,false,false,false] := by artifactEq
private theorem oneBit : bit (Pipeline.sample fault) = some true := by artifactEq

theorem sameOutput : observedFirst circuit = observedFirst reference :=
  Eq.trans (congrArg Prod.snd firstStep) (Eq.trans a0 b0.symm)

theorem actual : bit circuit = some true :=
  Eq.trans (congrArg (fun p : Q × Q => p.1.get? 16) firstStep) oneBit

theorem required : bit reference = some false := by artifactEq

def edges := List.replicate 8 rise
def outputs (xs : List (Q × Q)) := xs.map Prod.snd
private def low := [false,false,false,false]
private def high := [true,false,false,false]
private def early := [low,low,low,high,high,high,high,low]
private def normal := [low,low,low,low,low,low,low,high]

theorem fast : outputs (Sequential.trace (Pipeline.sample fault) start edges) = early := by artifactEq
theorem slow : outputs (Sequential.trace reference start edges) = normal := by artifactEq

private theorem witness :
    outputs (Sequential.trace (Pipeline.sample fault) start edges) ≠
    outputs (Sequential.trace reference start edges) := by
  intro eq
  have never : early ≠ normal := by decide
  exact never (fast.symm.trans (eq.trans slow))

private theorem observable (f : Q → Event → Q × Q)
    (h : Sequential.trace f start edges = Sequential.trace (Pipeline.sample fault) start edges) :
    outputs (Sequential.trace f start edges) ≠ outputs (Sequential.trace reference start edges) := by
  rw [h]
  exact witness

theorem different :
    outputs (Sequential.trace circuit start edges) ≠ outputs (Sequential.trace reference start edges) :=
  observable circuit (Pipeline.traces _ _ _ wiring start edges)

private theorem refute (s : Source) (d : Diagram.Candidate)
    (ok : accepted s) (link : Linked s d)
    (mismatch : outputs (Sequential.trace (step (machineOf s).1 (schedule s)) start edges) ≠
      outputs (Sequential.trace reference start edges)) :
    ¬ (∀ q es xs, History s q es xs ↔ xs = Sequential.trace reference q es) ∧
    ∃ b, Diagram.extract d = some b ∧
      outputs (Sequential.trace (Diagram.physical b) start edges) ≠
        outputs (Sequential.trace reference start edges) := by
  have h := (histories s ok start edges _).mpr rfl
  obtain ⟨b,eq,boardTrace⟩ := link.2
  exact ⟨fun allEvents => mismatch (congrArg outputs ((allEvents _ _ _).mp h)),b,eq,
    fun same => mismatch ((congrArg outputs ((boardTrace _ _ _).mp h)).trans same)⟩

theorem rejected :
    ¬ (∀ q es xs, History source q es xs ↔ xs = Sequential.trace reference q es) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      outputs (Sequential.trace (Diagram.physical b) start edges) ≠
        outputs (Sequential.trace reference start edges) :=
  refute _ _ ArtifactProof.correct.1 ArtifactProof.correct.2.2.2.2 different

-- With data_3 held high, the bypass toggles out[3] twice in eight
-- edges. The specified eight-stage chain must toggle it exactly once
-- between the two observations.
def stimulus : Pipeline.Stimulus := fun _ => rise.2.2
def trial := Pipeline.probe stimulus 3
def faulty := Sequential.trace (Pipeline.sample fault) start trial

theorem initial : Pipeline.atPin faulty 0 0 = some false := by artifactEq
theorem eighth : Pipeline.atPin faulty (Pipeline.cycles 3) 0 = some false := by artifactEq

private theorem fails (h : Q → List Event → List (Q × Q) → Prop)
    (tr : h start trial faulty) : ¬ Pipeline.responds ("rack",4) h := by
  intro good
  obtain ⟨b,old,now⟩ := good start stimulus 0 3 "data_3" faulty rfl tr
  change Pipeline.atPin faulty 0 0 = some b at old
  have eq := initial.symm.trans old
  cases eq
  have impossible : some false = some true := eighth.symm.trans now
  exact (by decide : some false ≠ some true) impossible

theorem late :
    ¬ Pipeline.responds ("rack",4) (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ¬ Pipeline.responds ("rack",4) (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es) := by
  have tr : History source start trial faulty :=
    (histories source ArtifactProof.correct.1 _ _ _).mpr (Pipeline.traces _ _ _ wiring _ _).symm
  have link : Linked source DiagramProof.frozen := ArtifactProof.correct.2.2.2.2
  obtain ⟨b,eq,boardTrace⟩ := link.2
  exact ⟨fails _ tr,b,eq,fails _ ((boardTrace _ _ _).mp tr)⟩

-- Emit the exact traces used in fast/slow. The receipt checks these
-- against the reported bit order and stimulus before it is written.
private def bits (q : Q) := String.mk (q.map (fun b => if b then '1' else '0'))

-- Audit every reported claim, including the first differing state or output.
def pinsTarget : Prop := Pipeline.InterfaceOK ("rack",4) (machineOf source)
def wiringTarget : Prop := Pipeline.Matches fault (machineOf source).1 (schedule source)
def firstStepTarget : Prop := circuit start rise = Pipeline.sample fault start rise
def sameOutputTarget : Prop := observedFirst circuit = observedFirst reference
def actualTarget : Prop := bit circuit = some true
def requiredTarget : Prop := bit reference = some false
def fastTarget : Prop := outputs (Sequential.trace (Pipeline.sample fault) start edges) = early
def slowTarget : Prop := outputs (Sequential.trace reference start edges) = normal
def differentTarget : Prop :=
    outputs (Sequential.trace circuit start edges) ≠ outputs (Sequential.trace reference start edges)
def initialTarget : Prop := Pipeline.atPin faulty 0 0 = some false
def eighthTarget : Prop := Pipeline.atPin faulty (Pipeline.cycles 3) 0 = some false
def rejectedTarget : Prop :=
    ¬ (∀ q es xs, History source q es xs ↔ xs = Sequential.trace reference q es) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      outputs (Sequential.trace (Diagram.physical b) start edges) ≠
        outputs (Sequential.trace reference start edges)

def lateTarget : Prop :=
    ¬ Pipeline.responds ("rack",4) (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ¬ Pipeline.responds ("rack",4) (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es)

open Lean in
run_cmd do
  for (name,target) in [
      (``pins,``pinsTarget),(``wiring,``wiringTarget),
      (``firstStep,``firstStepTarget),(``sameOutput,``sameOutputTarget),
      (``actual,``actualTarget),(``required,``requiredTarget),
      (``fast,``fastTarget),(``slow,``slowTarget),
      (``different,``differentTarget),(``rejected,``rejectedTarget),
      (``initial,``initialTarget),(``eighth,``eighthTarget),
      (``late,``lateTarget)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    unless th.type == (← getConstInfoDefn target).value do throwError "wrong target: {name}"

#eval IO.println (Lean.toJson [
    [bits (["data_3","data_2","data_1","data_0"].map rise.2.2)],
    (outputs (Sequential.trace (Pipeline.sample fault) start edges)).map bits,
    (outputs (Sequential.trace reference start edges)).map bits]).compress

#print axioms pins
#print axioms wiring
#print axioms firstStep
#print axioms sameOutput
#print axioms actual
#print axioms required
#print axioms fast
#print axioms slow
#print axioms different
#print axioms rejected
#print axioms initial
#print axioms eighth
#print axioms late
end PipelineBypass
