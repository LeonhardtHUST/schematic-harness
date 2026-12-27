import ConeIndex
open HDL
namespace Scaled
-- If the original equation order already matches a wire-then-port
-- schedule, verify it once. The general permutation checker handles
-- reordered statements.
private theorem mkSubset [DecidableEq α] (xs ys : List α)
    (h : ∀ i, i ∈ xs → i ∈ ys) : subset xs ys = true := by
  induction xs with
  | nil => rfl
  | cons i xs ih =>
    change (has i ys && subset xs ys) = true
    rw [listed _ _ (h i (.head _)), ih (fun j m => h j (.tail _ m))]
    rfl

private theorem holds {i : String} (ns : Names) (p : Program)
    (h : i ∈ ns ∨ i ∈ p.map Prod.fst) : i ∈ after ns p := by
  induction p generalizing ns with
  | nil => cases h with
    | inl e => exact e
    | inr e => cases e
  | cons g p ih =>
    obtain ⟨d,e⟩ := g
    apply ih (d :: ns)
    cases h with
    | inl e => exact .inl (.tail _ e)
    | inr e => cases e with
      | head => exact .inl (.head _)
      | tail _ m => exact .inr m

private theorem mem {i : String} (xs ys : Names) (e : i ∈ xs ++ ys) : i ∈ xs ∨ i ∈ ys := by
  induction xs with
  | nil => exact .inr e
  | cons x xs ih =>
    cases e with
    | head => exact .inl (.head _)
    | tail _ m => exact (ih m).elim (fun h => .inl (.tail _ h)) Or.inr

private theorem addLeft {i : String} {xs : Names} (ys : Names) (e : i ∈ xs) : i ∈ xs ++ ys := by
  induction e with
  | head => exact .head _
  | tail _ _ ih => exact .tail _ ih

private theorem addRight {i : String} {ys : Names} (xs : Names) (e : i ∈ ys) : i ∈ xs ++ ys := by
  induction xs with
  | nil => exact e
  | cons _ _ ih => exact .tail _ ih

private theorem rotate (xs ys : Names) : subset (xs ++ ys) (ys ++ xs) = true := by
  apply mkSubset
  intro i h
  exact (mem xs ys h).elim (addRight ys) (addLeft xs)

private theorem fresh (ns : Names) (p : Program) (h : good ns p = true) (i : String)
    (hi : i ∈ ns) : has i (p.map Prod.fst) = false := by
  induction p generalizing ns with
  | nil => rfl
  | cons g p ih =>
    obtain ⟨d,e⟩ := g
    have ne : i ≠ d := by
      intro eq
      subst i
      have no := (both h).1
      rw [listed d ns hi] at no
      contradiction
    change has i (d :: p.map Prod.fst) = false
    rw [has,if_neg ne]
    exact ih _ (both (both h).2).2 (.tail _ hi)

private theorem unique (ns : Names) (p : Program) (h : good ns p = true) :
    distinct (p.map Prod.fst) = true := by
  induction p generalizing ns with
  | nil => rfl
  | cons g p ih =>
    obtain ⟨d,e⟩ := g
    have rest := (both (both h).2).2
    change distinct (d :: p.map Prod.fst) = true
    rw [distinct,fresh _ _ rest d (.head _),ih _ rest]
    rfl

set_option synthInstance.maxSize 10000
def direct (m : Module) (p : Program) :=
  decide (p = equations m) &&
  decide (p.map Prod.fst = m.2.2.1 ++ outputs m)

def ready (m : Module) (p : Program) :=
  if direct m p then
    (index code (inputs m ++ outputs m ++ m.2.2.1)).2 &&
    ordered (index code (inputs m)).1 p
  else scheduled m p

theorem readyEq (m : Module) (p : Program) (h : ready m p = true) :
    scheduled m p = true := by
  unfold ready at h
  by_cases same : direct m p = true
  · rw [if_pos same] at h
    rw [scheduling]
    have eq := of_decide_eq_true (both same).1
    have ids := of_decide_eq_true (both same).2
    rw [dedup, orderEq _ _ (indexed _ _)] at h
    have obs : subset (outputs m) (after (inputs m) p) = true := by
      apply mkSubset
      intro i hi
      apply holds
      exact .inr (by rw [ids]; exact addRight _ hi)
    have sameP : equalSet (equations m) p = true := by
      rw [eq,equalSet,mkSubset _ _ (fun _ z => z)]
      rfl
    have uniq : distinct ((equations m).map Prod.fst) = true := eq ▸ unique _ _ (both h).2
    rw [certified, (both h).1, uniq, (both h).2,
      ids, equalSet, rotate, rotate,sameP,obs]
    rfl
  · rw [if_neg same] at h; exact h

end Scaled
