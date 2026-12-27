import TemporalProof

open Lean HDL SV Temporal TemporalProof
namespace TemporalAudit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def expectedDecoder := ∀ (ir params : Raw) (v : Bool) (m : Machine),
  decode ir params = some (v,m) ↔ Decodes ir params v m
def expectedEvidence := Decodes frozen.ir frozen.params frozen.vector frozen.graph
def expected := decode frozen.ir frozen.params = some (frozen.vector,frozen.graph)
run_cmd do
  for (name,target) in [(``Temporal.exactDecode,``expectedDecoder),
      (``TemporalProof.evidence,``expectedEvidence),(``TemporalProof.correct,``expected)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    let declaration ← getConstInfoDefn target
    unless th.type == declaration.value do throwError "wrong target: {name}"

theorem binding : frozen = readTemporalFiles := rfl
theorem raw : (frozen.ir,frozen.params) = rawTemporalFiles := rfl
theorem readIR : decode frozen.ir frozen.params = some legacyIR := TemporalProof.correct

#print axioms Temporal.lossless
#print axioms Temporal.done
#print axioms Temporal.exactDecode
#print axioms Temporal.unique
#print axioms Temporal.traces
#print axioms TemporalProof.tokens
#print axioms TemporalProof.config
#print axioms TemporalProof.params
#print axioms TemporalProof.ir
#print axioms TemporalProof.evidence
#print axioms TemporalProof.correct
#print axioms binding
#print axioms raw
#print axioms TemporalAudit.readIR
end TemporalAudit
