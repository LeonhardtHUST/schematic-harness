import ConeSplit
namespace Literals
open HDL Scaled

abbrev Mask := List (String × Bool)

-- A successful mask lists the input values needed to force one outcome.
-- The expanded terms already lower NAND and NOR to inverted AND and OR.
def read : Term → Bool → Option Mask
  | .ref i, v => some [(i,v)]
  | .inv a, v => read a (!v)
  | .bin k a b, v => if k = (if v then 3 else 5) then do
      let xs ← read a v
      let ys ← read b v
      some (xs ++ ys)
    else none
  | _, _ => none

def Holds (s : Values) (xs : Mask) := ∀ l, l ∈ xs → s l.1 = l.2

private theorem joined (s : Values) (xs ys : Mask) :
    Holds s (xs ++ ys) ↔ Holds s xs ∧ Holds s ys := by
  induction xs with
  | nil =>
    exact ⟨fun h => ⟨(fun _ m => by cases m),h⟩,fun h => h.2⟩
  | cons x xs ih =>
    rw [List.cons_append]
    constructor
    · intro h
      have rest := ih.mp (fun l m => h l (.tail _ m))
      refine ⟨?_,rest.2⟩
      intro l m
      cases m with
      | head => exact h _ (.head _)
      | tail _ j => exact rest.1 l j
    · intro h l m
      cases m with
      | head => exact h.1 _ (.head _)
      | tail _ j => exact ih.mpr ⟨fun a z => h.1 _ (.tail _ z),h.2⟩ l j

private theorem bin (v x y : Bool) :
    (op (if v then 3 else 5) x y = v) ↔ x = v ∧ y = v := by
  cases v <;> cases x <;> cases y <;> decide

theorem characterizes (s : Values) (t : Term) (v : Bool) (xs : Mask)
    (h : read t v = some xs) : eval s t = v ↔ Holds s xs := by
  induction t generalizing v xs with
  | bit _ | mux _ _ _ => contradiction
  | ref i =>
    rw [read] at h
    cases h
    constructor
    · intro e l m
      cases m with
      | head => exact e
      | tail _ m => cases m
    · intro h
      exact h _ (.head [])
  | inv a ih =>
    have eq : eval s (.inv a) = v ↔ eval s a = !v := by
      rw [eval]
      cases v <;> cases eval s a <;> decide
    exact eq.trans (ih _ _ h)
  | bin k a b ha hb =>
    rw [read] at h
    by_cases e : k = (if v then 3 else 5)
    · rw [if_pos e] at h
      cases f : read a v with
      | none => rw [f] at h; contradiction
      | some left =>
        rw [f] at h
        cases g : read b v with
        | none => rw [g] at h; contradiction
        | some right =>
          rw [g] at h
          cases h
          rw [eval,e]
          exact (bin _ _ _).trans ((and_congr (ha _ _ f) (hb _ _ g)).trans (joined _ _ _).symm)
    · rw [if_neg e] at h; contradiction

def matchAt (a b : Term) (v : Bool) :=
  match read a v, read b v with
  | some xs, some ys => fastSet (fun l : String × Bool => code l.1) xs ys
  | _, _ => false

private theorem subsetHolds {xs ys : Mask} (s : Values) (h : subset xs ys = true) :
    Holds s ys → Holds s xs := fun g l m => g l (found _ _ (each h l m))

theorem matched (a b : Term) (v : Bool) (h : matchAt a b v = true) (s : Values) :
    eval s a = eval s b := by
  unfold matchAt at h
  cases left : read a v with
  | none => rw [left] at h; contradiction
  | some xs =>
    cases right : read b v with
    | none => rw [left,right] at h; contradiction
    | some ys =>
      rw [left,right] at h
      change fastSet _ xs ys = true at h
      rw [sets] at h
      have e : eval s a = v ↔ eval s b = v :=
        (characterizes s _ _ _ left).trans (Iff.trans
          ⟨subsetHolds s (both h).2,subsetHolds s (both h).1⟩ (characterizes s _ _ _ right).symm)
      have recognize (x y v : Bool) : (x = v ↔ y = v) → x = y := by
        cases x <;> cases y <;> cases v <;> decide
      exact recognize _ _ v e

-- Keep the original branch check on smaller supports. For longer masks,
-- the input list must describe module inputs and cover every variable.
def one (m : Module) (p q : String → Term) (c : String × Names) :=
  if c.2.length > 17 ∧ p c.1 ≠ q c.1 then
    let a := p c.1
    let b := q c.1
    let t := (index code c.2).1
    included code c.2 (inputs m) && (known t a && (known t b &&
      (matchAt a b true || matchAt a b false)))
  else ConeSplit.one m p q c

theorem localEq (m : Module) (p q : Program) (c : String × Names)
    (member : c.1 ∈ outputs m) (h : one m (expand p) (expand q) c = true) (s : Values) :
    run p s c.1 = run q s c.1 := by
  unfold one at h
  by_cases long : c.2.length > 17 ∧ expand p c.1 ≠ expand q c.1
  · rw [if_pos long] at h
    rw [← expandEq,← expandEq]
    have ok := (both (both (both h).2).2).2
    cases e : matchAt (expand p c.1) (expand q c.1) true with
    | true => exact matched _ _ _ e s
    | false =>
      rw [e] at ok
      exact matched _ _ false ok s
  · rw [if_neg long] at h
    exact ConeSplit.localEq _ _ _ _ member h s

def pair (cs : Cones) (m : Module) (p q : String → Term) :=
  included code (selected cs) (outputs m) && all (one m p q) cs

theorem observations (cs : Cones) (a b : Module) (p q : Program)
    (ha : scheduled a p = true) (hb : scheduled b q = true)
    (ports : interfaceEq a b = true) (h : pair cs a (expand p) (expand q) = true) :
    SameOn cs a b := by
  obtain ⟨ins,outs,_,exA,exB,_⟩ := Scaled.observations [] a b p q ha hb ports rfl
  rw [scheduling] at ha hb
  rw [pair,inclusion] at h
  refine ⟨ins,outs,(both h).1,exA,exB,?_⟩
  intro s v w sv sw i hi
  have ia := found _ _ (each (both h).1 i hi)
  have ib := found _ _ (each (both outs).1 i ia)
  obtain ⟨c,m,rfl⟩ := selectedMember _ _ hi
  exact (uniqueOutputs _ _ ha s v sv _ ia).symm.trans
    ((localEq _ _ _ c ia (each (both h).2 c m) s).trans
      (uniqueOutputs _ _ hb s w sw _ ib))

-- Only the cross-comparison with the independent source uses masks.
-- The other three pairs still require the previous checkPair theorem.
def Evidence (b : Bundle) (r : Artifact) (cs : Cones) :=
  let a := b.2.2.1
  b.2.2.2 = some r ∧
  checkPair cs (source a) (schedule a) (order a) = true ∧
  checkPair cs b.2.1.1 b.2.1.2 (schedule a) = true ∧
  checkPair cs (source r) (schedule r) (order r) = true ∧
  pair cs (source r) (expand (schedule r)) (expand (schedule a)) = true

theorem verified (b : Bundle) (r : Artifact) (cs : Cones)
    (ready : base b = true) (ok : Evidence b r cs) : VerifiedOn b cs := by
  obtain ⟨eq,main,board,other,cross⟩ := ok
  have left := both ready
  have right := both left.2
  have shaped := both right.2
  have orderA := (both (both (both left.1).2).2).1
  refine ⟨checked cs _ left.1 main, Scaled.observations _ _ _ _ _ right.1 orderA shaped.1 board,?_⟩
  have ref := shaped.2
  rw [eq] at ref ⊢
  have readyR := (both ref).1
  have orderR := (both (both (both readyR).2).2).1
  exact ⟨checked cs _ readyR other, observations _ _ _ _ _ orderR orderA (both ref).2 cross⟩
end Literals
