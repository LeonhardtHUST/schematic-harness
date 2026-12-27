import CompositionProof

open HDL SV Composition CompositionProof Lean
namespace CompositionAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def matchingSolutions := ∀ d start s, Solution (expand d).2 start s ↔ Solves d start s
def eachEvent := ∀ (d : Design) (p : Program), certified (expand d).2 p = true →
    covers (expand d).1 (expand d).2 = true → ∀ q e out,
    EventStep d q e out ↔ out = step (expand d).1 p q e
def arbitraryTrace := ∀ (d : Design) (p : Program), certified (expand d).2 p = true →
    covers (expand d).1 (expand d).2 = true → ∀ q es xs,
    History d q es xs ↔ xs = Sequential.trace (step (expand d).1 p) q es
def anyFile := ∀ b, Composition.Checked b → Composition.Verified b
def evidenceType := Composition.Checked frozen
def expected := Composition.Verified frozen

run_cmd do
  for (name,target) in [(``solutions,``matchingSolutions),(``Composition.simultaneous,``eachEvent),
      (``Composition.traces,``arbitraryTrace),(``Composition.verified,``anyFile),
      (``CompositionProof.evidence,``evidenceType),(``correct,``expected)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    let defn ← getConstInfoDefn target
    unless th.type == defn.value do throwError "wrong target: {name}"

theorem binding : frozen = readComposition := rfl

#print axioms HDL.accepted
#print axioms HDL.deterministic
#print axioms HDL.total
#print axioms HDL.uniqueOutputs
#print axioms HDL.sameCorrect
#print axioms SV.traces
#print axioms Composition.shared
#print axioms Composition.isolated
#print axioms Composition.changeView
#print axioms Composition.composeEq
#print axioms Composition.solutions
#print axioms Composition.sampled
#print axioms Composition.simultaneous
#print axioms Composition.traces
#print axioms Composition.verified
#print axioms CompositionProof.evidence
#print axioms CompositionProof.correct
#print axioms binding
end CompositionAudit
