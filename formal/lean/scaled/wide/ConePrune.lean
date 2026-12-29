import ConeTheory
namespace Prune
open HDL Scaled

-- Unknown inputs have no assigned bit. A gate can still force its output
-- if both possible values of the remaining argument give the same result.
abbrev Partial := String → Option Bool
def agree (x y : Bool) : Option Bool := if x = y then some x else none

def binary (k : Nat) : Option Bool → Option Bool → Option Bool
  | some x, some y => some (op k x y)
  | some x, none => agree (op k x false) (op k x true)
  | none, some y => agree (op k false y) (op k true y)
  | none, none => none

def value (v : Partial) : Term → Option Bool
  | .ref i => v i
  | .bit b => some b
  | .inv t => (value v t).map Bool.not
  | .bin k a b => binary k (value v a) (value v b)
  | .mux c a b => (value v c).bind (fun x => if x then value v a else value v b)

def permits (u : Option Bool) (x : Bool) := u = some x ∨ u = none
def extendsBits (v : Partial) (s : Values) := ∀ i, permits (v i) (s i)

private theorem choice (f : Bool → Bool) (x : Bool) :
    permits (agree (f false) (f true)) (f x) := by
  unfold agree
  by_cases e : f false = f true
  · rw [if_pos e]; cases x
    · exact .inl rfl
    · exact .inl (congrArg some e)
  · exact .inr (if_neg e)

private theorem forced (v : Partial) (s : Values) (h : extendsBits v s) (t : Term) :
    permits (value v t) (eval s t) := by
  induction t with
  | ref i => exact h i
  | bit b => exact .inl rfl
  | inv t ih =>
    rw [value,eval]
    cases ih with
    | inl e => rw [e]; exact .inl rfl
    | inr e => rw [e]; exact .inr rfl
  | bin k a b ha hb =>
    rw [value,eval]
    cases ha with
    | inl x =>
      rw [x]
      cases hb with
      | inl y => rw [y]; exact .inl rfl
      | inr y => rw [y]; exact choice (op k (eval s a)) _
    | inr x =>
      rw [x]
      cases hb with
      | inl y => rw [y]; exact choice (fun z => op k z (eval s b)) _
      | inr y => rw [y]; exact .inr rfl
  | mux c a b hc ha hb =>
    rw [value,eval]
    cases hc with
    | inr e => rw [e]; exact .inr rfl
    | inl e =>
      rw [e]
      cases eval s c with
      | false => exact hb
      | true => exact ha

def equal (v : Partial) (a b : Term) : Bool :=
  match value v a, value v b with
  | some x, some y => decide (x = y)
  | _, _ => false

private theorem already (a b : Term) (v : Partial) (s : Values)
    (ok : extendsBits v s) (h : equal v a b = true) : eval s a = eval s b := by
  unfold equal at h
  cases forced v s ok a with
  | inr x => rw [x] at h; contradiction
  | inl x =>
    rw [x] at h
    cases forced v s ok b with
    | inr y => rw [y] at h; contradiction
    | inl y => rw [y] at h; exact of_decide_eq_true h

def walk (a b : Term) : Names → Partial → Bool
  | [], v => equal v a b
  | i::ns, v => if equal v a b then true else
    walk a b ns (put v i (some false)) && walk a b ns (put v i (some true))

private theorem walkEq (a b : Term) (ns : Names) (v : Partial) (s : Values)
    (ok : extendsBits v s) (h : walk a b ns v = true) : eval s a = eval s b := by
  induction ns generalizing v with
  | nil => exact already a b v s ok h
  | cons i ns ih =>
    by_cases done : equal v a b = true
    · exact already a b v s ok done
    · rw [walk,if_neg done] at h
      apply ih (put v i (some (s i)))
      · intro j
        by_cases e : j = i
        · subst j; exact .inl (if_pos rfl)
        · rw [put,if_neg e]; exact ok _
      · cases s i with
        | false => exact (both h).1
        | true => exact (both h).2

-- Keep the original checker proposition even when large branches collapse.
private theorem exhaustive (a b : Term) (eq : ∀ s, eval s a = eval s b)
    (ns : Names) (v : Values) : splitEq a b ns v = true := by
  induction ns generalizing v with
  | nil => exact decide_eq_true (eq v)
  | cons _ _ ih => rw [splitEq, ih, ih]; rfl

def fast (p q : String → Term) (c : String × Names) :=
  let a := p c.1
  let b := q c.1
  if a = b then true else
    decide (c.2.length ≤ 16) &&
    (reads c.2 a && (reads c.2 b && walk a b c.2 (fun _ => none)))

private theorem one (p q : Program) (c : String × Names) (h : fast (expand p) (expand q) c = true) :
    compareOne p q c = true := by
  unfold compareOne
  unfold fast at h
  dsimp only at h ⊢
  by_cases e : expand p c.1 = expand q c.1
  · exact if_pos e
  · rw [if_neg e] at h ⊢
    have eq := fun s => walkEq _ _ _ _ s (fun _ => .inr rfl) (both (both (both h).2).2).2
    rw [(both h).1,(both (both h).2).1,(both (both (both h).2).2).1,exhaustive _ _ eq]
    rfl

private theorem every (p q : Program) (cs : Cones)
    (h : all (fast (expand p) (expand q)) cs = true) : all (compareOne p q) cs = true := by
  induction cs with
  | nil => rfl
  | cons c cs ih =>
    rw [all,one p q c (both h).1,ih (both h).2]; rfl

def pair (cs : Cones) (m : Module) (p q : String → Term) :=
  included code (selected cs) (outputs m) && all (fast p q) cs

theorem pairEq (cs : Cones) (m : Module) (p q : Program) {f g : String → Term}
    (ef : expand p = f) (eg : expand q = g) (h : pair cs m f g = true) :
    checkPair cs m p q = true := by
  subst f g
  rw [checkPair,(both h).1,every p q cs (both h).2]; rfl
end Prune
