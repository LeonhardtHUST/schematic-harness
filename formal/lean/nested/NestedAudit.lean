import NestedProof

open HDL SV Composition Nested NestedProof Lean
namespace NestedAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def leafEquations := ∀ tree s, Satisfies (flatten tree) s ↔ Nested.Solves tree s
def event := ∀ tree design, Mirrors tree design → ∀ q e out,
    Nested.EventStep tree design q e out ↔ Composition.EventStep design q e out
def trace := ∀ tree design, Mirrors tree design → ∀ q es xs,
    Nested.History tree design q es xs ↔ Composition.History design q es xs
def general := ∀ b tree, Nested.Checked b tree → Nested.Verified b tree
def hypothesis := Nested.Checked frozen t
def expected := Nested.Verified frozen t

run_cmd do
  for (name,target) in [(``connections,``leafEquations),(``Nested.simultaneous,``event),
      (``histories,``trace),(``Nested.verified,``general),(``evidence,``hypothesis),(``correct,``expected)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    let defn ← getConstInfoDefn target
    unless th.type == defn.value do throwError "wrong target: {name}"

theorem binding : files = readNested := rfl

#print axioms HDL.accepted
#print axioms HDL.deterministic
#print axioms HDL.total
#print axioms HDL.uniqueOutputs
#print axioms HDL.sameCorrect
#print axioms SV.traces
#print axioms Composition.localEq
#print axioms Composition.simultaneous
#print axioms Composition.traces
#print axioms Nested.connections
#print axioms Nested.isolated
#print axioms Nested.network
#print axioms Nested.sampled
#print axioms Nested.simultaneous
#print axioms Nested.histories
#print axioms Nested.verified
#print axioms NestedProof.recursiveEq
#print axioms NestedProof.evidence
#print axioms NestedProof.correct
#print axioms binding
end NestedAudit
