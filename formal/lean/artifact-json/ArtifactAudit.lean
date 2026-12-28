import ArtifactProof

namespace ArtifactAudit
open Artifact ArtifactCase ArtifactProof Lean
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def result := Verified source board temporal.ir temporal.params
  (instances.map Prod.fst) (diagram.map Prod.fst)
def link := ∀ s b, accepted s → Wiring s b → Linked s b
def tableResult := instances.map (fun t => rows t.2.2) = (expectedRows source).map some
def sheetResult := diagram.map (fun t => sheet t.2.2) =
  (board.map Diagram.Candidate.sheet).map some

run_cmd do
  for (name,target) in [(``Artifact.traces,``link),(``instanceTable,``tableResult),
      (``sheetPins,``sheetResult),(``correct,``result)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    unless th.type == (← getConstInfoDefn target).value do throwError "wrong target: {name}"

-- Reconstruct both independently checked candidates, including the source
-- bytes and wire correspondence, from the final files in this audit.
elab "currentSource" : term => do
  if ← System.FilePath.pathExists "instances.json" then
    Elab.Term.elabTerm (← `(let pair := readNested; Source.nested pair.1 pair.2)) none
  else
    Elab.Term.elabTerm (← `(Source.flat readSVFiles)) none

elab "currentBoard" : term => do
  if !(← System.FilePath.pathExists "diagram.json") then
    return toExpr (none : Option Diagram.Candidate)
  let ir ← IO.FS.readFile "sequential.json"
  let drawing ← IO.FS.readFile "diagram.json"
  let wires ← IO.FS.readFile "wires.json"
  let .ok b := Diagram.load ir drawing wires | throwError "bad board"
  return toExpr (some b)

theorem binding : source = currentSource ∧ board = currentBoard ∧ temporal = readTemporalFiles ∧
    (temporal.ir,temporal.params) = rawTemporalFiles ∧
    instances.map Prod.fst = artifactRaw "instances.json" ∧
    diagram.map Prod.fst = artifactRaw "diagram.json" :=
  ⟨rfl,rfl,rfl,rfl,rfl,rfl⟩

#print axioms Artifact.exactDecode
#print axioms Artifact.unique
#print axioms Artifact.wires
#print axioms Artifact.histories
#print axioms Artifact.traces
#print axioms Artifact.verified
#print axioms ArtifactCase.evidence
#print axioms ArtifactProof.instanceTokens
#print axioms ArtifactProof.instanceTree
#print axioms ArtifactProof.instanceTable
#print axioms ArtifactProof.sheetTokens
#print axioms ArtifactProof.sheetTree
#print axioms ArtifactProof.sheetPins
#print axioms ArtifactProof.decoded
#print axioms ArtifactProof.correct
#print axioms binding
end ArtifactAudit
