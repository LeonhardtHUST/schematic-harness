import SVProof
open SV SVProof Lean

namespace SVAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def grammar := ∀ (cfg : Override) (n : Nat) (s : HDL.Stream) (m : Machine),
    (parser cfg n).run s = some (m,[]) ↔ (parser cfg n).derives s m []
def everyTrace := ∀ (a b : Machine) (p r : HDL.Program), a.1 = b.1 →
    HDL.certified a.2 p = true → HDL.certified b.2 r = true →
    HDL.Equivalent a.2 b.2 → covers a.1 a.2 = true →
    ∀ (q : Q) (es : List Event),
      Sequential.trace (step a.1 p) q es = Sequential.trace (step b.1 r) q es
def checkedImplies := ∀ b, Checked b → Verified b
def expectedCheck := Checked frozen
def expected := Verified frozen

run_cmd do
  for (name,target) in [(``SV.parses,``grammar),(``SV.traces,``everyTrace),
      (``SV.verified,``checkedImplies),(``SVProof.evidence,``expectedCheck),
      (``SVProof.correct,``expected)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    let defn ← getConstInfoDefn target
    unless th.type == defn.value do throwError "wrong target: {name}"

theorem binding : frozen = readSVFiles := rfl

#print axioms HDL.accepted
#print axioms HDL.complete
#print axioms HDL.unique
#print axioms HDL.recognizes
#print axioms HDL.deterministic
#print axioms HDL.total
#print axioms HDL.uniqueOutputs
#print axioms HDL.sameCorrect
#print axioms SV.parses
#print axioms SV.projections
#print axioms SV.simultaneous
#print axioms SV.traces
#print axioms SV.verified
#print axioms SVProof.evidence
#print axioms SVProof.correct
#print axioms binding
end SVAudit
