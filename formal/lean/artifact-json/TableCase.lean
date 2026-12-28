import NestedProof
import ArtifactLink

namespace ArtifactCase
open Artifact

def source : Source := .nested NestedProof.frozen NestedProof.t
def board : Option Diagram.Candidate := none

theorem evidence : accepted source ∧ optional (Wiring source) board :=
  ⟨NestedProof.correct,True.intro⟩
end ArtifactCase
