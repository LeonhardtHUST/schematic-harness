import Capture
import TraceCase

namespace CaptureFault
open HDL SV Artifact ArtifactCase
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- The two regenerated boards share a three-event probe. On capture, a low
-- reset and a disabled edge must preserve the all-ones internal reset word.
-- On edge_capture, 0,0,1 must leave previous low even as changed goes high.
def request : Pipeline.Request := readRequest
def width := 34
def layout (extended : Bool) : Capture.Layout := ⟨width,extended⟩
def extended := request.1 == "edge_capture"
def zero (h : Bool) : Q := List.replicate ((layout h).last+1+width) false
def clear : Event := (none,false,fun _ => false)
def off : Values := fun _ => false
def stop : Event := (some true,true,off)
def data : Values := fun x => x == "en"
def edge : Event := (some true,true,data)
def events (h : Bool) := [if h then stop else clear,stop,edge]
def offset (h : Bool) := if h then width+2 else width-1
def seen (h : Bool) (xs : List (Q × Q)) := Capture.pin xs 2 (offset h)
def faulty := Sequential.trace (step (machineOf source).1 (schedule source))
  (zero extended) (events extended)

theorem pins : request.1 = (layout extended).moduleName ∧ request.2 = width ∧
    Capture.InterfaceOK (layout extended) (machineOf source) := by
  unfold Capture.InterfaceOK
  refine ⟨?_,?_,?_,?_,?_,?_⟩ <;> artifactEq

-- The regenerated board has one documented defect: capture clears the
-- hidden data bank on reset, while edge_capture taps the current tag into
-- previous instead of the stored change flag.
def fault : Capture.Fault := ⟨width,extended,!extended,extended⟩

theorem wiring : Capture.FaultMatches fault (machineOf source).1 (schedule source) := by
  unfold Capture.FaultMatches
  refine ⟨?_,?_,?_,?_⟩ <;> artifactEq

theorem faultyTrace :
    faulty = Sequential.trace (Capture.faultSample fault) (zero extended) (events extended) :=
  Capture.faultTraces fault (machineOf source).1 (schedule source) wiring
    (zero extended) (events extended)

def reference := Sequential.trace (Capture.sample (layout extended)) (zero extended) (events extended)
def modelTrace := Sequential.trace (Capture.faultSample fault) (zero extended) (events extended)

-- Check each trace against its concrete normal form in its own auxiliary
-- lemma; comparing two unfolded traces directly exhausts the kernel budget.
elab "foHint" : term => return Lean.toExpr ((modelTrace.take 2).map Prod.snd)
elab "fsHint" : term => return Lean.toExpr ((modelTrace.take 2).map Prod.fst)
elab "roHint" : term => return Lean.toExpr ((reference.take 2).map Prod.snd)
elab "rsHint" : term => return Lean.toExpr ((reference.take 2).map Prod.fst)

private theorem foEq : (faulty.take 2).map Prod.snd = foHint := by
  rw [faultyTrace]; artifactEq
private theorem roEq : (reference.take 2).map Prod.snd = roHint := by artifactEq
private theorem fsEq : (faulty.take 2).map Prod.fst = fsHint := by
  rw [faultyTrace]; artifactEq
private theorem rsEq : (reference.take 2).map Prod.fst = rsHint := by artifactEq

-- Neither fault is visible in the first two complete output samples.
-- The bad reset already corrupts the first hidden bit. The early history
-- tap keeps even the internal states identical until the third event.
theorem hidden :
    (faulty.take 2).map Prod.snd = (reference.take 2).map Prod.snd :=
  foEq.trans roEq.symm
theorem internal :
    (faulty.take 2).map Prod.fst =
      (if extended then (reference.take 2).map Prod.fst else List.replicate 2 (zero false)) ∧
    (reference.head?.bind fun v => v.1.get? ((layout extended).last+1)) = some (!extended) := by
  rw [fsEq]
  refine ⟨?_,?_⟩
  · rw [rsEq]; artifactEq
  · artifactEq

-- The early change detector reads one instead of zero. The bad reset
-- reads zero instead of one.
theorem wrong : seen extended faulty = some extended := by
  unfold seen; rw [faultyTrace]; artifactEq
theorem wanted : seen extended reference = some (!extended) := by
  unfold seen; artifactEq

private theorem fails (h : Bool) (history : Q → List Event → List (Q × Q) → Prop)
    (xs : List (Q × Q)) (run : history (zero h) (events h) xs)
    (bad : seen h xs = some h) : ¬ Capture.responds (layout h) history := by
  intro law
  cases h with
  | false =>
    have start : Capture.primed clear := Or.inl rfl
    have gap : Capture.pauses [stop] := ⟨⟨rfl,fun _ => rfl⟩,True.intro⟩
    have must : seen false xs = some true :=
      law.2.2.1 _ clear [stop] data _ start gap rfl run (width-1) (by decide)
    exact (by decide : some false ≠ some true) (bad.symm.trans must)
  | true =>
    have must : seen true xs = some false := (law.2.2.2 rfl _ off off data _ run).2
    exact (by decide : some true ≠ some false) (bad.symm.trans must)

theorem rejected :
    ¬ Capture.responds (layout extended) (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ¬ Capture.responds (layout extended)
        (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es) := by
  have tr : History source (zero extended) (events extended) faulty :=
    (histories source ArtifactProof.correct.1 _ _ _).mpr rfl
  have link : Linked source DiagramProof.frozen := ArtifactProof.correct.2.2.2.2
  obtain ⟨b,eq,boardTrace⟩ := link.2
  exact ⟨fails _ _ _ tr wrong,b,eq,fails _ _ _ ((boardTrace _ _ _).mp tr) wrong⟩

theorem binding : request = readRequest := rfl
-- Audit every reported claim, including the first differing state or output.
def pinsTarget : Prop := request.1 = (layout extended).moduleName ∧ request.2 = width ∧
    Capture.InterfaceOK (layout extended) (machineOf source)
def hiddenTarget : Prop :=
    (faulty.take 2).map Prod.snd = (reference.take 2).map Prod.snd
def internalTarget : Prop :=
    (faulty.take 2).map Prod.fst =
      (if extended then (reference.take 2).map Prod.fst else List.replicate 2 (zero false)) ∧
    (reference.head?.bind fun v => v.1.get? ((layout extended).last+1)) = some (!extended)
def wrongTarget : Prop := seen extended faulty = some extended
def wantedTarget : Prop := seen extended reference = some (!extended)
def bindingTarget : Prop := request = readRequest
def rejectedTarget : Prop :=
    ¬ Capture.responds (layout extended) (History source) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ¬ Capture.responds (layout extended)
        (fun q es xs => xs = Sequential.trace (Diagram.physical b) q es)

open Lean in
run_cmd do
  for (name,target) in [
      (``pins,``pinsTarget),(``hidden,``hiddenTarget),
      (``internal,``internalTarget),(``wrong,``wrongTarget),
      (``wanted,``wantedTarget),(``rejected,``rejectedTarget),
      (``binding,``bindingTarget)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    unless th.type == (← getConstInfoDefn target).value do throwError "wrong target: {name}"

#eval IO.println (Lean.toJson [some width, some (offset extended),
    (seen extended modelTrace).map Bool.toNat,(seen extended reference).map Bool.toNat]).compress
#print axioms pins
#print axioms hidden
#print axioms internal
#print axioms wrong
#print axioms wanted
#print axioms rejected
#print axioms binding
end CaptureFault
