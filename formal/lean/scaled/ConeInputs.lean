import ReadArtifact
import ConeTheory
import ConeSchedule

open Lean HDL Scaled

namespace ConeInputs
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

noncomputable def frozen : Bundle := readBundleFiles

-- Use separate kernel reductions so no single proof must retain the
-- normalization cache for two lexers, two parsers and five netlists.
noncomputable abbrev actual := frozen.2.2.1
def ifPresent (f : Artifact → Bool) (r : Option Artifact := frozen.2.2.2) :=
  match r with
  | none => true
  | some a => f a

-- Submit Eq.refl true directly. The kernel still has to reduce the whole
-- goal to true = true, but the tactic no longer performs that reduction a
-- second time in the elaborator.
elab "kernelBool" : tactic => do
  let goal ← Elab.Tactic.getMainGoal
  goal.assign (mkApp2 (mkConst ``Eq.refl [.succ .zero]) (mkConst ``Bool) (mkConst ``Bool.true))
  Elab.Tactic.replaceMainGoal []

theorem sourceScan : scanned actual = true := by kernelBool
theorem sourceParse : parsed actual = true := by kernelBool
theorem sourceReady : scheduled (source actual) (schedule actual) = true :=
  readyEq _ _ (by kernelBool)
theorem decodedReady : scheduled (decoded actual) (order actual) = true :=
  readyEq _ _ (by kernelBool)
set_option synthInstance.maxSize 10000
def needsCheck (d : Diagram) (a : Artifact) :=
  if d = (decoded a, order a) then true else ready d.1 d.2

private theorem reuse (d : Diagram) (a : Artifact)
    (known : scheduled (decoded a) (order a) = true) (h : needsCheck d a = true) :
    scheduled d.1 d.2 = true := by
  by_cases eq : d = (decoded a, order a)
  · subst d; exact known
  · rw [needsCheck,if_neg eq] at h; exact readyEq _ _ h

theorem diagramReady : needsCheck frozen.2.1 actual = true := by kernelBool
theorem diagramPorts : interfaceEq frozen.2.1.1 (source actual) = true := by kernelBool
theorem otherScan : ifPresent scanned = true := by kernelBool
theorem otherParse : ifPresent parsed = true := by kernelBool
theorem otherReady : ifPresent (fun r => ready (source r) (schedule r)) = true := by kernelBool
theorem readbackReady : ifPresent (fun r => ready (decoded r) (order r)) = true := by kernelBool
theorem otherPorts : ifPresent (fun r => interfaceEq (source r) (source actual)) = true := by kernelBool

private theorem joint {a b : Bool} (ha : a = true) (hb : b = true) : (a && b) = true := by
  rw [ha,hb]; rfl

private theorem optional (a : Artifact) (r : Option Artifact)
    (scan : ifPresent scanned r = true) (parse : ifPresent parsed r = true)
    (src : ifPresent (fun x => ready (source x) (schedule x)) r = true)
    (readback : ifPresent (fun x => ready (decoded x) (order x)) r = true)
    (ports : ifPresent (fun x => interfaceEq (source x) (source a)) r = true) :
    refBase a r = true := by
  cases r with
  | none => rfl
  | some _ => exact joint (joint scan (joint parse (joint (readyEq _ _ src) (readyEq _ _ readback)))) ports

private theorem assemble (b : Bundle)
    (scan : scanned b.2.2.1 = true) (parse : parsed b.2.2.1 = true)
    (src : scheduled (source b.2.2.1) (schedule b.2.2.1) = true)
    (graph : scheduled (decoded b.2.2.1) (order b.2.2.1) = true)
    (diagram : needsCheck b.2.1 b.2.2.1 = true)
    (ports : interfaceEq b.2.1.1 (source b.2.2.1) = true)
    (ref : refBase b.2.2.1 b.2.2.2 = true) : Scaled.base b = true :=
  joint (joint scan (joint parse (joint src graph))) (joint (reuse _ _ graph diagram) (joint ports ref))

theorem base : Scaled.base frozen = true :=
  assemble frozen sourceScan sourceParse sourceReady decodedReady diagramReady diagramPorts
    (optional actual frozen.2.2.2 otherScan otherParse otherReady readbackReady otherPorts)

def readSelection (text : String) : Except String Cones := do
  let data ← (← Json.parse text).getArr?
  if data.isEmpty then throw "missing output selection"
  data.toList.mapM fun j => do
    let name ← HDL.text j "name"
    let support ← (← (← j.getObjVal? "support").getArr?).toList.mapM Json.getStr?
    return (name,support)

elab "readCones" : term => do
  match readSelection (← IO.FS.readFile "cones.json") with
  | .ok cs => return toExpr cs
  | .error msg => throwError "Invalid selection: {msg}"
end ConeInputs
