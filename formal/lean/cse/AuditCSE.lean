import VerifyCSE
open Lean Lowering Sequential ScheduleTrace VerifyCSE

namespace AuditCSE

def commGoal := ∀ (op : Nat) (x y : Bool), 3 ≤ op →
  operation op x y = operation op y x
def valueGoal := ∀ (g : Gate Nat) (target : CSE.Code) (s : State Nat),
  CSE.occurs g target = true → CSE.realizes (run target s) g
def simulationGoal := ∀ (f : CSE.Map) (source target : CSE.Code) (known s t : State Nat),
  Schedule.ordered source known = true → CSE.checked f target source = true →
  CSE.agree f known s (run target t) →
  CSE.agree f (CSE.available source known) (run source s) (run target t)
def preserveGoal := ∀ (inputs roots : List Nat) (f : CSE.Map) (source target : CSE.Code),
  CSE.valid inputs roots f source target = true → ∀ (s : State Nat) (j : Nat),
  roots.contains j = true → run source s j = run target s (f j)
def traceGoal := ∀ {Q I : Type} (inputs roots : List Nat) (f : CSE.Map) (source target : CSE.Code),
  CSE.valid inputs roots f source target = true → ∀ (m : Machine Q I),
  protectedCut roots m = true → ∀ q events,
  trace (sample m (run source)) q events = trace (sample m (CSE.projected f target)) q events
def legalGoal := CSE.valid inputs roots redirect source target.1 = true ∧
    CSE.valid inputs roots redirect source actual.1 = true
def bindingGoal := target.2 = roots.map redirect ∧ actual.2 = roots.map redirect
def eqGoal := ∀ s : State Nat, roots.map (run source s) = target.2.map (run target.1 s) ∧
    roots.map (run source s) = actual.2.map (run actual.1 s)

run_cmd do
  for (goal, expected) in [(``CSE.commute,``commGoal), (``CSE.value,``valueGoal),
    (``CSE.simulation,``simulationGoal), (``CSE.preserves,``preserveGoal),
    (``CSE.traces,``traceGoal), (``legal,``legalGoal), (``bound,``bindingGoal),
    (``equivalent,``eqGoal)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let target ← getConstInfoDefn expected
    unless th.type == target.value do throwError "wrong target: {goal}"

set_option maxRecDepth 8192 in
theorem binding : frozen = readCSE := rfl

#print axioms CSE.commute
#print axioms CSE.value
#print axioms CSE.simulation
#print axioms CSE.preserves
#print axioms CSE.traces
#print axioms legal
#print axioms bound
#print axioms equivalent
#print axioms binding
end AuditCSE
