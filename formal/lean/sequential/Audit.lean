import Pipeline

open Lean Lowering Sequential Pipeline

namespace AuditPipeline

universe u v w
def expectedTrace := ∀ {Q : Type u} {I : Type v} {O : Type w} (f g : Q → I → Q × O),
  (∀ q i, f q i = g q i) → ∀ q is, trace f q is = trace g q is

def expectedSample := ∀ {Q I : Type} (m : Machine Q I) (c d : Circuit),
  (∀ s j, c s j = d s j) → ∀ q i, sample m c q i = sample m d q i

def expectedRule := ∀ {Q I : Type} (m : Machine Q I) (code : List (Gate Nat))
  (scratch : State Slot) (q : Q) (is : List I),
  trace (sample m (run code)) q is = trace (sample m (project (lower code) scratch)) q is

def expectedMatch := Check.actual.2 = lower Check.actual.1
def expectedLink := src.1 = Check.actual.1
def expectedLowered := ∀ (scratch : State Slot) (q : Q) (events : List Event),
  trace (sample (machine src) (project Check.actual.2 scratch)) q events =
  trace (impl src) q events
def expectedSteps := ∀ (q : Q) (i : Event),
  impl src q i = spec q i ∧ impl dst q i = spec q i
def expectedTraces := ∀ (q : Q) (events : List Event),
  trace (impl src) q events = trace spec q events ∧
  trace (impl dst) q events = trace spec q events

run_cmd do
  for (goal, expected) in [(``traceEq,``expectedTrace), (``sampleEq,``expectedSample),
      (``lowerTrace,``expectedRule), (``Check.matchesRule,``expectedMatch),
      (``linked,``expectedLink), (``lowered,``expectedLowered),
      (``steps,``expectedSteps), (``traces,``expectedTraces)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem {goal}"
    let target ← getConstInfoDefn expected
    unless th.type == target.value do throwError "wrong target: {goal}"

set_option maxRecDepth 8192
theorem binding : frozen = loadPipeline ∧ Check.frozen = readWitness := ⟨rfl,rfl⟩

#print axioms traceEq
#print axioms sampleEq
#print axioms lowerTrace
#print axioms Check.matchesRule
#print axioms linked
#print axioms lowered
#print axioms steps
#print axioms traces
#print axioms binding
end AuditPipeline
