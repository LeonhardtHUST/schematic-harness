import ArtifactProof
open HDL SV ArtifactCase ArtifactProof Artifact

namespace TraceCase
open Lean in
elab "readRequest" : term => do
  let .ok j := Json.parse (← IO.FS.readFile "pipeline.json") | throwError "Invalid request"
  let .ok kind := text j "model" | throwError "Invalid pipeline"
  let .ok w := (j.getObjVal? "width").bind Json.getNat? | throwError "Invalid width"
  return toExpr (kind,w)

-- Use a proposed state only after the kernel reduces both parts of the
-- transition, including every observed bit. This bounds reduction by one step.
theorem advance {f : Q → Event → Q × Q} {q : Q} {e : Event} {es : List Event}
    {x : Q × Q} {xs : List (Q × Q)} (head : f q e = x)
    (tail : Sequential.trace f x.1 es = xs) :
    Sequential.trace f q (e::es) = x::xs := by
  rw [Sequential.trace,head]
  exact congrArg (List.cons x) tail

-- Transport an independently specified transition from the decoded machine
-- to both the HDL history and the circuit recovered from the drawing.
theorem transport (f : Q → Event → Q × Q)
    (same : ∀ q es, Sequential.trace (step (machineOf source).1 (schedule source)) q es =
      Sequential.trace f q es) :
    (∀ q es xs, History source q es xs ↔ xs = Sequential.trace f q es) ∧
    ∃ b, Diagram.extract DiagramProof.frozen = some b ∧
      ∀ q es, Sequential.trace (Diagram.physical b) q es = Sequential.trace f q es := by
  have trace := fun q es xs => (histories source ArtifactProof.correct.1 q es xs).trans
    (iff_of_eq (congrArg (xs = ·) (same q es)))
  refine ⟨trace,?_⟩
  have link : Linked source DiagramProof.frozen := ArtifactProof.correct.2.2.2.2
  obtain ⟨b,eq,boardTrace⟩ := link.2
  refine ⟨b,eq,?_⟩
  intro q es
  exact (trace q es _).mp ((boardTrace q es _).mpr rfl)
end TraceCase
