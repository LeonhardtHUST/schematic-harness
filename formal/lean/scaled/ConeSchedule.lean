import ConeIndex
open HDL
namespace Scaled
-- If the original equation order already matches a wire-then-port
-- schedule, verify it once. The general permutation checker handles
-- reordered statements.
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

-- For a direct schedule, good already checks every write against the
-- preceding writes and all inputs. Only the inputs need a separate index.
private theorem absent (b : Bool) (no : b = true → False) : b = false := by
  cases b with
  | false => rfl
  | true => exact False.elim (no rfl)

private theorem assoc (xs ys zs : Names) : xs ++ ys ++ zs = xs ++ (ys ++ zs) := by
  induction xs with
  | nil => rfl
  | cons x _ ih => exact congrArg (List.cons x) ih

private theorem parts (xs ys : Names) : distinct (xs ++ ys) = true ↔
    distinct xs = true ∧ distinct ys = true ∧ ∀ i, i ∈ xs → i ∉ ys := by
  induction xs with
  | nil => exact ⟨fun h => ⟨rfl,h,fun _ e => nomatch e⟩, fun h => h.2.1⟩
  | cons x xs ih =>
    change distinct (x :: (xs ++ ys)) = true ↔ _
    constructor
    · intro h
      obtain ⟨a,b,c⟩ := ih.mp (both h).2
      have no (m : x ∈ xs ++ ys) : False := by
        have z := (both h).1
        rw [listed _ _ m] at z; contradiction
      have z : has x xs = false := absent _ fun e => no (addLeft ys (found _ _ e))
      refine ⟨by rw [distinct,z,a]; rfl,b,?_⟩
      intro i m
      cases m with
      | head => exact fun e => no (addRight xs e)
      | tail _ e => exact c i e
    · rintro ⟨a,b,c⟩
      have rest := ih.mpr ⟨(both a).2,b,fun i e => c i (.tail _ e)⟩
      have missing : has x (xs ++ ys) = false := by
        apply absent
        intro z
        cases mem xs ys (found _ _ z) with
        | inl e =>
          have t := (both a).1
          rw [listed _ _ e] at t; contradiction
        | inr e => exact c x (.head _) e
      rw [distinct,missing,rest]; rfl

private theorem declarations (ins ws outs : Names) (p : Program)
    (inputsOK : distinct ins = true) (order : good ins p = true)
    (drives : p.map Prod.fst = ws ++ outs) :
    distinct (ins ++ outs ++ ws) = true := by
  have writes := unique _ _ order
  rw [drives] at writes
  obtain ⟨w,o,disjoint⟩ := (parts ws outs).mp writes
  rw [assoc]
  refine (parts _ _).mpr ⟨inputsOK,(parts _ _).mpr ⟨o,w,fun i e m => disjoint i m e⟩,?_⟩
  intro i hi m
  have h := fresh ins p order i hi
  rw [drives,listed _ _ (found _ _ (each (rotate outs ws) i m))] at h
  contradiction

set_option synthInstance.maxSize 10000
def direct (m : Module) (p : Program) :=
  decide (p = equations m) &&
  decide (p.map Prod.fst = m.2.2.1 ++ outputs m)

def ready (m : Module) (p : Program) :=
  if direct m p then
    (index code (inputs m)).2 &&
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
    rw [certified, declarations _ _ _ _ (both h).1 (both h).2 ids, uniq, (both h).2,
      ids, equalSet, rotate, rotate,sameP,obs]
    rfl
  · rw [if_neg same] at h; exact h

end Scaled
