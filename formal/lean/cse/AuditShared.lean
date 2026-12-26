import Shared
open Lean Lowering Sequential ScheduleTrace VerifyCSE Shared

namespace AuditShared

def portsGoal := shape = expectedShape ∧ roots = [4,6,7,8,4,1,0] ∧
    aliases = [(4,3),(6,5),(8,7)]
def coverGoal := protectedCut roots (machine roots) = true
def stepGoal := ∀ q e, before q e = spec q e
def traceGoal := ∀ q events, trace before q events = trace spec q events ∧
  trace after q events = trace spec q events

run_cmd do
  for (goal,expected) in [(``interfaceOrder,``portsGoal),(``covered,``coverGoal),
      (``steps,``stepGoal),(``traces,``traceGoal)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let target ← getConstInfoDefn expected
    unless th.type == target.value do throwError "wrong target: {goal}"

#print axioms interfaceOrder
#print axioms covered
#print axioms steps
#print axioms traces
end AuditShared
