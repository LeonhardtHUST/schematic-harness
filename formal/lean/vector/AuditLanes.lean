import Lanes

open Lean Lowering Sequential Lanes

namespace AuditLanes

def expectedMatch := Check.actual.2 = lower Check.actual.1
def expectedLane := ∀ {W O : Type} (pick : W → Bool) (reset : W × W)
  (outputs : W × W → O) (q : W × W) (events : List (Option Bool × Bool × W)),
  (trace (pipe reset outputs) q events).map (fun row => projectQ pick row.1) =
  (trace (pipe (projectQ pick reset) id) (projectQ pick q)
    (events.map (projectI pick))).map Prod.fst
def expectedEmittedLane := ∀ (pick : Word → Bool) (q : Q) (events : List Event),
  (trace (impl dst) q events).map (fun row => projectQ pick row.1) =
  (trace (pipe (projectQ pick ((false,true),(true,false))) id)
    (projectQ pick q) (events.map (projectI pick))).map Prod.fst
def expectedLink := src.1 = Check.actual.1
def expectedLowered := ∀ (scratch : State Slot) (q : Q) (events : List Event),
  trace (sample (machine src) (project Check.actual.2 scratch)) q events =
  trace (impl src) q events
def expectedSource := ∀ (q : Q) (i : Event), impl src q i = circuit Bool.xor q i
def expectedEmitted := ∀ (q : Q) (i : Event), impl dst q i = circuit loweredMix q i
def expectedSteps := ∀ (q : Q) (i : Event),
  impl src q i = spec q i ∧ impl dst q i = spec q i
def expectedTraces := ∀ (q : Q) (events : List Event),
  trace (impl src) q events = trace spec q events ∧
  trace (impl dst) q events = trace spec q events

run_cmd do
  for (goal, expected) in [(``Check.matchesRule,``expectedMatch),
      (``lane,``expectedLane), (``emittedLane,``expectedEmittedLane),
      (``linked,``expectedLink), (``lowered,``expectedLowered),
      (``sourceLayout,``expectedSource), (``emittedLayout,``expectedEmitted),
      (``steps,``expectedSteps), (``traces,``expectedTraces)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let target ← getConstInfoDefn expected
    unless th.type == target.value do throwError "wrong target: {goal}"

set_option maxRecDepth 8192
theorem binding : frozen = readLanes ∧ Check.frozen = readWitness := ⟨rfl,rfl⟩

#print axioms Check.matchesRule
#print axioms lane
#print axioms emittedLane
#print axioms linked
#print axioms lowered
#print axioms sourceLayout
#print axioms emittedLayout
#print axioms steps
#print axioms traces
#print axioms binding

end AuditLanes
