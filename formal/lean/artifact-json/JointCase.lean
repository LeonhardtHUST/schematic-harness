import NestedProof
import DiagramProof
import ArtifactLink

namespace ArtifactCase
open Artifact

def source : Source := .nested NestedProof.frozen NestedProof.t
def board : Option Diagram.Candidate := some DiagramProof.frozen

theorem evidence : accepted source ∧ optional (Wiring source) board :=
  ⟨NestedProof.correct,DiagramProof.correct,rfl,rfl⟩
end ArtifactCase
