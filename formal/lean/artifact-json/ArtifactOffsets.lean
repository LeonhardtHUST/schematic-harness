import ArtifactChunks
import ArtifactLink

namespace Wide
open Artifact HDL Temporal Lean

set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

theorem runBind {p : Grammar α} {k : α → Grammar β} {ts r : Stream} {x : α}
    {t : Option (β × Stream)} (a : p.run ts = some (x,r)) (b : (k x).run r = t) :
    (p >>= k).run ts = t := by
  change (p.run ts).bind (fun y => (k y.1).run y.2) = t
  rw [a]
  exact b

theorem cons {n : Nat} {ts : Stream} {x : String × Value} {xs : Fields} (rest : Stream)
    (a : (member (value 9)).run ts = some (x,","::rest))
    (b : (items (member (value 9)) n).run rest = some (xs,["}"])) :
    (items (member (value 9)) (n+1)).run ts = some (x::xs,["}"]) := by
  rw [items]
  apply runBind a
  apply runBind (show (optionalToken ",").run (","::rest) = some (true,rest) from rfl)
  apply runBind b
  rfl

theorem last {n : Nat} {ts : Stream} {x : String × Value}
    (a : (member (value 9)).run ts = some (x,["}"])) :
    (items (member (value 9)) (n+1)).run ts = some ([x],["}"]) := by
  rw [items]
  apply runBind a
  rfl

theorem seq (p : Grammar α) (k : α → Grammar β) (ts : Stream) :
  (p >>= k).run ts = (p.run ts).bind (fun y => (k y.1).run y.2) := rfl

theorem objRun {depth : Nat} {ts r : Stream} {xs : Fields}
    (a : (items (member (value depth)) fuel).run ts = some (xs,"}"::r))
    (b : (optionalToken "}").run ts = some (false,ts))
    (c : distinct (xs.map Prod.fst) = true) :
    (value (depth+1)).run ("{"::ts) = some (.obj xs,r) := by
  rw [value, seq, show (optionalToken "{").run ("{"::ts) = some (true,ts) from rfl]
  dsimp only [Option.bind]
  rw [if_pos rfl, seq,b]
  dsimp only [Option.bind]
  rw [if_neg (by decide : false ≠ true), seq,a]
  dsimp only [Option.bind]
  rw [c]
  rfl

theorem obj {depth : Nat} {ts : Stream} {xs : Fields}
    (a : (items (member (value depth)) fuel).run ts = some (xs,["}"]))
    (b : (optionalToken "}").run ts = some (false,ts))
    (c : distinct (xs.map Prod.fst) = true) :
    finish (value (depth+1)) ("{" :: ts) = some (Value.obj xs) := by
  exact (Temporal.done _ _ _).mpr (((value (depth+1)).correct _ _ _).mp (objRun a b c))

-- Commas end raw slices. At a top-level member boundary, advancing the
-- number of preceding commas leaves the original tail with no copying.
-- These offsets only provide witnesses for the grammar proof.
abbrev Reading := Raw × List Stream × List Nat × Fields

-- Keep the quoted terms shallow enough for elaboration on the default
-- process stack. The scan still checks all characters of the flattened lists.
private def slices {α : Type} (xs : List α) : List (List α) := Id.run do
  let mut rest := xs
  let mut acc := []
  for _ in [:(xs.length / 1536)] do
    acc := rest.take 1536 :: acc
    rest := rest.drop 1536
  return (rest :: acc).reverse

-- The final binding reads the file again. Keep the original partition and
-- order, including empty slices, while limiting the depth of the quoted list.
private def quoteList {α : Type} [ToExpr α] (xs : List α) : MetaM Expr := do
  if xs.length ≤ 4096 then return toExpr xs
  Meta.mkAppM ``List.join #[toExpr (slices xs)]

-- For the diagram, use the same bounded quotation on both sides of binding.
-- The standard reader still handles instances and all other files.
elab_rules : term
  | `(artifactRaw $file:str) => do
    unless file.getString == "diagram.json" do Elab.throwUnsupportedSyntax
    let raw := partition (← IO.FS.readFile file.getString).data
    Meta.mkAppM ``Option.some #[← quoteList raw]

elab "readSections" : term => do
  let raw := partition (← IO.FS.readFile "diagram.json").data
  let some chunks := raw.mapM (fun s => Artifact.scan fuel s.data []) | throwError "invalid input"
  let "{"::ts := chunks.join | throwError "invalid object"
  let mut rest := ts
  let mut start := 0
  let mut offsets := []
  let mut entries := []
  for _ in [:10] do
    let some (x,r) := (member (value 9)).run rest | throwError "missing member"
    let n := rest.length - r.length
    let comma := r.head? == some ","
    offsets := start :: offsets
    start := start + ((rest.take (if comma then n+1 else n)).filter (· == ",")).length
    entries := x :: entries
    rest := if comma then r.drop 1 else r
  unless rest == ["}"] do throwError "trailing input"
  let rawExpr ← quoteList raw
  let chunksExpr ← quoteList chunks
  let tailExpr ← Meta.mkAppM ``Prod.mk #[chunksExpr,toExpr (offsets.reverse,entries.reverse)]
  Meta.mkAppM ``Prod.mk #[rawExpr,tailExpr]

noncomputable def sections : Reading := readSections
noncomputable def suffix (i : Nat) : Stream :=
  if i = 0 then sections.2.1.join.drop 1
  else (sections.2.1.drop ((sections.2.2.1.get? i).getD 0)).join
noncomputable def fields := sections.2.2.2
noncomputable def doc : Artifact.Reading := (sections.1,"{"::suffix 0,.obj fields)
noncomputable def atKey (i : Nat) := (fields.get? i).getD ("",.yes)
end Wide
