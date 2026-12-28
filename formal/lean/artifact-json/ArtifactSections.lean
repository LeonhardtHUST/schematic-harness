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

theorem obj {depth : Nat} {ts : Stream} {xs : Fields}
    (a : (items (member (value depth)) fuel).run ts = some (xs,["}"]))
    (b : (optionalToken "}").run ts = some (false,ts))
    (c : distinct (xs.map Prod.fst) = true) :
    finish (value (depth+1)) ("{" :: ts) = some (Value.obj xs) := by
  have h : (value (depth+1)).run ("{" :: ts) = some (Value.obj xs,[]) := by
    rw [value, seq, show (optionalToken "{").run ("{"::ts) = some (true,ts) from rfl]
    dsimp only [Option.bind]
    rw [if_pos rfl, seq,b]
    dsimp only [Option.bind]
    rw [if_neg (by decide : false ≠ true), seq,a]
    dsimp only [Option.bind]
    rw [c]
    rfl
  exact (Temporal.done _ _ _).mpr (((value (depth+1)).correct _ _ _).mp h)

-- Each ending comma belongs to the preceding key-value pair. These are
-- untrusted split points for the kernel proof, not an alternative grammar.
abbrev Reading := Raw × List Stream × Fields
elab "readSections" : term => do
  let raw := partition (← IO.FS.readFile "diagram.json").data
  let some ("{"::ts) := Artifact.tokens raw | throwError "invalid object"
  let mut rest := ts
  let mut parts := []
  let mut entries := []
  for _ in [:10] do
    let some (x,r) := (member (value 9)).run rest | throwError "missing member"
    let n := rest.length - r.length
    let comma := r.head? == some ","
    parts := (rest.take (if comma then n+1 else n)) :: parts
    entries := x :: entries
    rest := if comma then r.drop 1 else r
  unless rest == ["}"] do throwError "trailing input"
  return toExpr (raw,parts.reverse ++ [rest],entries.reverse)

noncomputable def sections : Reading := readSections
noncomputable def suffix (i : Nat) : Stream := (sections.2.1.drop i).join
noncomputable def fields := sections.2.2
noncomputable def doc : Artifact.Reading := (sections.1,"{"::suffix 0,.obj fields)
noncomputable def atKey (i : Nat) := (fields.get? i).getD ("",.yes)
end Wide
