import ConeTheory
namespace Scaled
open HDL

-- Equality of expanded syntax preserves both the direct comparison and
-- the existing small-input fallback, including for repeated writes.
private theorem substEq (f g : String → Term) (h : ∀ i, f i = g i) (e : Term) :
    instantiate f e = instantiate g e := by
  induction e with
  | ref i => exact h i
  | bit _ => rfl
  | inv _ ih => rw [instantiate,instantiate,ih]
  | bin _ _ _ a b => rw [instantiate,instantiate,a,b]
  | mux _ _ _ a b c => rw [instantiate,instantiate,a,b,c]

private theorem stackTerms (p r : Program) (t : Tree Net)
    (h : ∀ i, resolve t i = lookup Term.ref r i) (i : String) :
    resolve (terms p t) i = lookup Term.ref (stack p r) i := by
  induction p generalizing r t with
  | nil => exact h i
  | cons net rest ih =>
    obtain ⟨d,e⟩ := net
    rw [terms,stack]
    apply ih
    intro j
    rw [resolve,lookup]
    by_cases b : j = d
    · subst j
      rw [store,if_pos rfl]
      exact substEq _ _ h e
    · rw [if_neg b,preserve _ _ _ _ _ _ b]
      exact h j

theorem expandBuild (p : Program) (i : String) :
    expand p i = build p Term.ref i :=
  stackTerms p [] _ (fun j => emptyRef j _ _) i

def indexedMatch (ns : Names) (p q : Program) (i : String) : Bool :=
  let a := expand p i
  let b := expand q i
  if a = b then true else if ns.length ≤ 16 then splitEq a b ns zero else false

theorem indexedOutputs (ns : Names) (p q : Program) (outs : Names) :
    all (indexedMatch ns p q) outs = all (outputsMatch ns p q) outs := by
  induction outs with
  | nil => rfl
  | cons i rest ih =>
    rw [all,all,ih,indexedMatch,outputsMatch,expandBuild,expandBuild]

end Scaled
