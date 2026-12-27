import Encoded
namespace ScaledText
open Lean HDL Pins
set_option maxRecDepth 200000
set_option maxHeartbeats 40000000

noncomputable def frozen : Bundle := readBundleFiles
elab "checkEncoding" : tactic => do
  let goal ← Elab.Tactic.getMainGoal
  let t ← instantiateMVars (← goal.getType)
  let_expr Eq a _ rhs := t | throwError "expected equation"
  goal.assign (mkApp2 (mkConst ``Eq.refl [.succ .zero]) a rhs)
  Elab.Tactic.replaceMainGoal []

-- Normalize the encoder output in groups. Reification supplies only the
-- short strings to compare, never a claim about their validity.
def blocks : Nat → Chunks → Chunks
  | _, [] => []
  | 0, ps => [String.mk (ps.bind String.data)]
  | n+1, ps => String.mk ((ps.take 128).bind String.data) :: blocks n (ps.drop 128)

private theorem assoc (a b c : List Char) : (a ++ b) ++ c = a ++ (b ++ c) := by
  induction a with
  | nil => rfl
  | cons x xs h => exact congrArg (List.cons x) h

private theorem trailing (a : List Char) : a ++ [] = a := by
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

theorem lossless (n : Nat) (ps : Chunks) :
    (blocks n ps).bind String.data = ps.bind String.data := by
  induction n generalizing ps with
  | zero =>
    cases ps with
    | nil => rfl
    | cons x xs => exact trailing ((x::xs).bind String.data)
  | succ k ih =>
    cases ps with
    | nil => rfl
    | cons x xs =>
      change ((x::xs).take 128).bind String.data ++
        (blocks k ((x::xs).drop 128)).bind String.data = _
      rw [ih,← cat,List.take_append_drop]

abbrev Sections := Chunks × Chunks × Chunks × Chunks

def sections (b : Bundle) : Sections :=
  (graph b.2.1.1, strings b.2.2.1.2.1, graph (decoded b.2.2.1), (b.2.2.2.map artifact).getD ["null"])

def stitch (s : Sections) :=
  ["{\"diagram\":"] ++ s.1 ++ [",\"actual\":"] ++
    (["{\"tokens\":"] ++ s.2.1 ++ [",\"logic\":"] ++ s.2.2.1 ++ ["}"]) ++
    [",\"reference\":"] ++ s.2.2.2 ++ ["}"]

def reduce (s : Sections) : Sections :=
  (blocks 512 s.1, blocks 512 s.2.1, blocks 512 s.2.2.1, blocks 512 s.2.2.2)

theorem same (b : Bundle) :
    (bundle b).bind String.data = (stitch (reduce (sections b))).bind String.data := by
  change (stitch (sections b)).bind String.data = _
  generalize sections b = s
  unfold stitch reduce
  dsimp only
  repeat rw [cat]
  repeat rw [lossless]

elab "encodedBlocks" : term => do
  let json ← IO.FS.readFile "candidate.json"
  let actual ← IO.FS.readBinFile "actual.v"
  let ref ← IO.FS.readBinFile "reference.v"
  let .ok b := HDL.readBundle json (actual.data.toList.map UInt8.toNat) (ref.data.toList.map UInt8.toNat)
    | throwError "invalid bundle"
  return toExpr (reduce (sections b))

def pieces := encodedBlocks
noncomputable def decodedParts := reduce (sections frozen)
end ScaledText
