import ShuffleTrace
open Lean Lowering Sequential Schedule ScheduleTrace ShuffleTrace VerifyFusion VerifySchedule

namespace AuditTrace
def sampleGoal := ∀ {Q I : Type} (roots : List Nat) (m : Machine Q I) (c d : Circuit),
  protectedCut roots m = true → (∀ s j, roots.contains j = true → c s j = d s j) →
  ∀ q i, sample m c q i = sample m d q i
def composeGoal := ∀ {Q I : Type} (roots : List Nat) (original prepared : List (Gate Nat))
  (blocks : List Fusion.Block) (emitted dead : List (Gate Slot)) (pre mid post : List Nat),
  replay pre original = some (Fusion.source blocks) → Fusion.safe roots blocks = true →
  replay mid (Fusion.target blocks) = some prepared →
  replay post (lower prepared) = some (emitted ++ dead) →
  (∀ j, roots.contains j = true → untouched (0,j) dead = true) →
  ∀ m : Machine Q I, protectedCut roots m = true →
  ∀ scratch q events, trace (sample m (run original)) q events =
    trace (sample m (project emitted scratch)) q events
def portGoal := ports = (["C","A","B"], ["W","Y","Z"]) ∧
  roots = [3,5,8] ∧ pairs = [(7,8)]
def coverGoal := protectedCut roots machine = true
def stepGoal := ∀ q e, sample machine (run original) q e = spec q e
def traceGoal := ∀ scratch q events,
  trace (sample machine (run original)) q events = trace spec q events ∧
  trace (sample machine (project emitted scratch)) q events = trace spec q events
def omittedGoal := covers roots missing.outputs = true ∧ protectedCut roots missing = false ∧
  trace kept (true,false) pulse = [((false,true),[false]), ((true,true),[true])] ∧
  trace lost (true,false) pulse = [((false,true),[false]), ((false,true),[false])]

run_cmd do
  for (goal, target) in [(``sampleRoots,``sampleGoal), (``composeTrace,``composeGoal),
    (``interfaceOrder,``portGoal), (``covered,``coverGoal), (``steps,``stepGoal),
    (``traces,``traceGoal), (``omittedDriver,``omittedGoal)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let defn ← getConstInfoDefn target
    unless th.type == defn.value do throwError "wrong target: {goal}"

set_option maxRecDepth 8192 in
theorem binding : VerifySchedule.frozen = readSchedule := rfl

#print axioms sampleRoots
#print axioms composeTrace
#print axioms interfaceOrder
#print axioms covered
#print axioms steps
#print axioms traces
#print axioms omittedDriver
#print axioms binding
end AuditTrace
