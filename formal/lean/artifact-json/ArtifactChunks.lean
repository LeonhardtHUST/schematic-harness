import Lean
open Lean
namespace Chunks
-- Keep the kernel conversion cache local to each subgoal. The generated
-- declaration is checked independently, then referenced in the main proof.
elab "artifactEq" : tactic => do
  let goal ← Elab.Tactic.getMainGoal
  let t ← instantiateMVars (← goal.getType)
  let_expr Eq a _ rhs := t | throwError "expected equation"
  let value := mkApp2 (mkConst ``Eq.refl [.succ .zero]) a rhs
  let name ← Meta.mkAuxLemma [] t value
  goal.assign (mkConst name)
  Elab.Tactic.replaceMainGoal []


variable {α β : Type}

private theorem revAux (xs ys zs : List α) :
    (xs ++ ys).reverseAux zs = ys.reverseAux (xs.reverseAux zs) := by
  induction xs generalizing zs with
  | nil => rfl
  | cons _ _ ih => rw [List.cons_append,List.reverseAux_cons,List.reverseAux_cons,ih]

private theorem tailAux (xs ys zs : List α) :
    xs.reverseAux (ys ++ zs) = xs.reverseAux ys ++ zs := by
  induction xs generalizing ys with
  | nil => rfl
  | cons _ _ ih => rw [List.reverseAux_cons,List.reverseAux_cons,← List.cons_append,ih]

-- List.mapM is tail-recursive. Moving a prefix out of its accumulator
-- lets the kernel check each slice independently without extensionality.
private theorem shift (f : α → Option β) (xs : List α) (acc pre : List β) :
    List.mapM.loop f xs (acc ++ pre) = (List.mapM.loop f xs acc).map (pre.reverse ++ ·) := by
  induction xs generalizing acc with
  | nil =>
    rw [List.mapM.loop,List.mapM.loop]
    change some ((acc ++ pre).reverseAux []) = some (pre.reverseAux [] ++ acc.reverseAux [])
    rw [revAux,← tailAux]
    rfl
  | cons x xs ih =>
    rw [List.mapM.loop,List.mapM.loop]
    cases f x with
    | none => rfl
    | some y => exact ih (y::acc)

private theorem loop (f : α → Option β) (xs ys : List α) (acc : List β) :
    List.mapM.loop f (xs ++ ys) acc =
      (List.mapM.loop f xs acc).bind (fun vs => (ys.mapM f).map (vs ++ ·)) := by
  induction xs generalizing acc with
  | nil => exact shift f ys [] acc
  | cons x xs ih =>
    rw [List.cons_append,List.mapM.loop,List.mapM.loop]
    cases f x with
    | none => rfl
    | some y => exact ih (y::acc)

-- The final block always checks the whole remaining suffix.
theorem block (n : Nat) {f : α → Option β} {xs : List α} {ys : List β}
    (a : (xs.take n).mapM f = some (ys.take n)) (b : (xs.drop n).mapM f = some (ys.drop n)) :
    xs.mapM f = some ys := by
  calc
    _ = (xs.take n ++ xs.drop n).mapM f := congrArg (fun zs => zs.mapM f) (List.take_append_drop n xs).symm
    _ = _ := by
      unfold List.mapM at a ⊢
      rw [loop,a,b]
      change some (ys.take n ++ ys.drop n) = _
      rw [List.take_append_drop]

end Chunks
