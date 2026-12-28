import SVProof
import DiagramProof
import ArtifactLink

namespace ArtifactCase
open Artifact

def source : Source := .flat SVProof.frozen
def board : Option Diagram.Candidate := some DiagramProof.frozen

theorem evidence : accepted source ∧ optional (Wiring source) board :=
  ⟨SVProof.correct,DiagramProof.correct,rfl,rfl⟩
end ArtifactCase
