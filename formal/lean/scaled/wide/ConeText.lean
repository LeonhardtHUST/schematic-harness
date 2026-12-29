import ConeInputs
import Encoded

namespace ConeText
open Lean HDL Pins ConeInputs
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- Lean 4.8's general list rewriting lemmas here use propext. The
-- constructor proofs keep this audit at the same empty axiom set.
private theorem assoc {α} (a b c : List α) : (a ++ b) ++ c = a ++ (b ++ c) := by
  induction a with
  | nil => rfl
  | cons x xs h => exact congrArg (List.cons x) h

private theorem trailing {α} (a : List α) : a ++ [] = a := by
  induction a with
  | nil => rfl
  | cons x xs h => exact congrArg (List.cons x) h

private theorem cat (a b : Chunks) :
    (a ++ b).bind String.data = a.bind String.data ++ b.bind String.data := by
  induction a with
  | nil => rfl
  | cons x xs ih =>
    change x.data ++ (xs ++ b).bind String.data =
      (x.data ++ xs.bind String.data) ++ b.bind String.data
    rw [ih,assoc]

-- Keep the canonical Pins.bundle encoding. The reference graph can be
-- much larger than either the editable diagram or the exported gates.
def head (m : HDL.Module) : Chunks :=
  let n := m.2.2.1.length
  let ps := m.2.1.map (port ((equations m).drop n))
  ["{\"ir_version\":\"logic-ir/1.0\",\"module\":",quoted m.1,",\"ports\":"] ++
    array ps ++ [",\"nodes\":","["]

def nodes (m : HDL.Module) : Program := (equations m).take m.2.2.1.length
def entries (xs : Program) := ((xs.map node).intersperse [","]).join
private def comma : Program → Program → Chunks
  | [], _ => []
  | _::_, [] => []
  | _::_, _::_ => [","]

def leading (xs ys : Program) := entries xs ++ comma xs ys

private theorem merge (xs ys : Program) : entries (xs ++ ys) = leading xs ys ++ entries ys := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    cases xs with
    | nil =>
      cases ys with
      | nil =>
        change node x ++ [] = ((node x ++ []) ++ []) ++ []
        rw [trailing ((node x ++ []) ++ []),trailing (node x ++ [])]
      | cons y zs =>
        change node x ++ ("," :: entries (y::zs)) = ((node x ++ []) ++ [","]) ++ entries (y::zs)
        rw [trailing,assoc]
        rfl
    | cons y zs =>
      have eq : comma (x::y::zs) ys = comma (y::zs) ys := by cases ys <;> rfl
      change node x ++ ("," :: entries ((y::zs) ++ ys)) =
        ((node x ++ ("," :: entries (y::zs))) ++ comma (x::y::zs) ys) ++ entries ys
      unfold leading at ih
      rw [ih,eq,assoc,assoc,assoc]
      rfl

private theorem splitRows (xs : Program) :
    entries xs = leading (xs.take 192) (xs.drop 192) ++ entries (xs.drop 192) := by
  have h := merge (xs.take 192) (xs.drop 192)
  rw [List.take_append_drop] at h
  exact h

private theorem graphRows (m : HDL.Module) :
    graph m = head m ++ entries (nodes m) ++ ["]","}"] := by
  unfold graph head nodes array
  dsimp only
  repeat rw [assoc]
  try rfl

-- Two cuts limit the cost of normalizing the reference nodes. The last
-- block keeps every remaining node, including when there are more than 576.
def blocks (b : Bundle) (r : Artifact) : List Chunks :=
  let a := b.2.2.1
  let p := nodes (decoded r)
  let q := p.drop 192
  let s := q.drop 192
  [["{\"diagram\":"] ++ graph b.2.1.1,
   [",\"actual\":","{\"tokens\":"] ++ strings a.2.1,
   [",\"logic\":"] ++ graph (decoded a) ++ ["}"],
   [",\"reference\":","{\"tokens\":"] ++ strings r.2.1 ++ [",\"logic\":"],
   head (decoded r), leading (p.take 192) q, leading (q.take 192) s, entries s, ["]","}","}","}"]]

private theorem unjoin (p : Chunks) (ps : List Chunks) : (p::ps).join = p ++ ps.join := rfl

theorem same (b : Bundle) (r : Artifact) (e : b.2.2.2 = some r) :
    bundle b = (blocks b r).join := by
  unfold bundle
  rw [e,show (Option.map artifact (some r)).getD ["null"] = artifact r from rfl]
  unfold blocks artifact
  dsimp only
  rw [graphRows (decoded r),splitRows,splitRows ((nodes (decoded r)).drop 192)]
  repeat rw [unjoin]
  repeat rw [assoc]
  try rfl

abbrev Hints := List (String × String)

-- Each untrusted hint supplies the current section and its entire suffix.
-- The kernel checks the section, its join with the next suffix and the
-- equality of the first suffix with the original text.
elab "readChunks" : term => do
  let json ← IO.FS.readFile "candidate.json"
  let raw ← IO.FS.readBinFile "actual.v"
  let text ← IO.FS.readBinFile "reference.v"
  let .ok b := HDL.readBundle json (raw.data.toList.map UInt8.toNat) (text.data.toList.map UInt8.toNat)
    | throwError "invalid bundle"
  let ps := blocks b (b.2.2.2.getD b.2.2.1)
  let values := ps.foldr (fun p (acc : Hints) =>
      let s := String.mk (p.bind String.data)
      (s,s ++ (acc.headD default).2) :: acc) []
  return toExpr values

def Valid (ps : List Chunks) (hs : Hints) :=
  ps.join.bind String.data = (hs.headD default).2.data

theorem step (ps : List Chunks) (hs : Hints)
    (a : (ps.headD []).bind String.data = (hs.headD default).1.data)
    (b : (hs.headD default).1.data ++ ((hs.drop 1).headD default).2.data = (hs.headD default).2.data)
    (c : Valid (ps.drop 1) (hs.drop 1)) : Valid ps hs := by
  unfold Valid at *
  rw [← b,← a,← c,← cat]
  cases ps <;> rfl

def afterN {α} : Nat → List α → List α
  | 0, xs => xs
  | n+1, xs => (afterN n xs).drop 1

def hints : Hints := readChunks
noncomputable abbrev ps n := afterN n (blocks frozen spec)
abbrev hs n := afterN n hints
abbrev Phase n := Valid (ps n) (hs n)

theorem advance (k : Nat)
    (a : ((ps k).headD []).bind String.data = ((hs k).headD default).1.data)
    (b : ((hs k).headD default).1.data ++ (((hs k).drop 1).headD default).2.data =
      ((hs k).headD default).2.data)
    (c : Phase (k+1)) : Phase k := step _ _ a b c

theorem close : Phase 8 := advance 8 (by kernelEq) (by kernelEq) (by unfold Phase Valid; kernelEq)
theorem remainingNodes : Phase 7 := advance 7 (by kernelEq) (by kernelEq) close
theorem middleNodes : Phase 6 := advance 6 (by kernelEq) (by kernelEq) remainingNodes
end ConeText
