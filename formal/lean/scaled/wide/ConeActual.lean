import ReadArtifact
import ConeTheory
import ConeSchedule

open Lean HDL Scaled

namespace ConeInputs
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000
set_option synthInstance.maxSize 10000

noncomputable def frozen : Bundle := readBundleFiles

-- Use separate kernel reductions so no single proof must retain the
-- normalization cache for two lexers, two parsers and five netlists.
noncomputable abbrev actual := frozen.2.2.1
noncomputable abbrev spec := frozen.2.2.2.getD actual

-- The kernel checks the equation by reduction. For the lexer and parser
-- compare the computed lists directly, without a second traversal by
-- DecidableEq. As before, no evaluator outside the kernel proves equality.
elab "kernelEq" : tactic => do
  let goal ← Elab.Tactic.getMainGoal
  let target ← instantiateMVars (← goal.getType)
  let_expr Eq a _ rhs := target | throwError "expected equation"
  goal.assign (mkApp2 (mkConst ``Eq.refl [.succ .zero]) a rhs)
  Elab.Tactic.replaceMainGoal []

theorem joint {a b : Bool} (ha : a = true) (hb : b = true) : (a && b) = true := by
  rw [ha,hb]; rfl

theorem sourceScan : scanned actual = true :=
  decide_eq_true (show lex fuel (contents actual.1) = some (actual.2.1.map ascii) by kernelEq)
theorem sourceParse : parsed actual = true :=
  joint (decide_eq_true (show (scalar fuel).run actual.2.1 = some (source actual,[]) by kernelEq))
    (by kernelEq)
theorem sourceReady : scheduled (source actual) (schedule actual) = true :=
  readyEq _ _ (by kernelEq)
theorem decodedReady : scheduled (decoded actual) (order actual) = true :=
  readyEq _ _ (by kernelEq)
private theorem reuse (d : Diagram) (a : Artifact)
    (known : scheduled (decoded a) (order a) = true)
    (eq : d = (decoded a, order a)) : scheduled d.1 d.2 = true := by
  subst d
  exact known

theorem diagramReady : scheduled frozen.2.1.1 frozen.2.1.2 = true := by
  first | exact reuse frozen.2.1 actual decodedReady rfl | exact readyEq _ _ (by kernelEq)
theorem diagramPorts : interfaceEq frozen.2.1.1 (source actual) = true := by kernelEq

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
