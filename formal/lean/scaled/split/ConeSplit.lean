import ConePrune

namespace ConeSplit
open HDL Scaled

-- The existing pruned checker is applied to one output at a time. It
-- still limits every non-structural comparison to sixteen free inputs.
private theorem single (m : Module) (p q : Program) (c : String × Names)
    (member : c.1 ∈ outputs m) (h : Prune.fast (expand p) (expand q) c = true) (s : Values) :
    run p s c.1 = run q s c.1 := by
  have ok : Prune.pair [c] m (expand p) (expand q) = true := by
    rw [Prune.pair,inclusion]
    change ((has c.1 (outputs m) && true) && (Prune.fast _ _ c && true)) = true
    rw [listed _ _ member,h]; rfl
  exact localCorrect p q c (both (both (Prune.pairEq [c] m p q rfl rfl ok)).2).1 s

-- Evaluate an already expanded output after fixing just the first input.
-- No extra assumption is made about the value of any other input.
def restrict (i y : String) (v : Bool) (t : Term) : Program := [(i,.bit v),(y,t)]

private theorem restored (i y : String) (t : Term) (ns : Names)
    (h : reads ns t = true) (s : Values) :
    run (restrict i y (s i) t) s y = eval s t := by
  change put (put s i (s i)) y (eval (put s i (s i)) t) y = eval s t
  rw [put,if_pos rfl]
  apply readsEq ns _ _ _ _ h
  intro j _
  by_cases e : j = i
  · subst j; exact if_pos rfl
  · exact if_neg e

def branch (c : String × Names) (a b : Term) (v : Bool) :=
  let fix := restrict (c.2.headD "") c.1 v
  Prune.fast (expand (fix a)) (expand (fix b)) (c.1,c.2.drop 1)

def one (m : Module) (p q : String → Term) (c : String × Names) :=
  if c.2.length = 17 ∧ p c.1 ≠ q c.1 then
    let a := p c.1
    let b := q c.1
    included code c.2 (inputs m) && (reads c.2 a && (reads c.2 b &&
      (branch c a b false && branch c a b true)))
  else Prune.fast p q c

theorem localEq (m : Module) (p q : Program) (c : String × Names)
    (member : c.1 ∈ outputs m) (h : one m (expand p) (expand q) c = true) (s : Values) :
    run p s c.1 = run q s c.1 := by
  unfold one at h
  by_cases cut : c.2.length = 17 ∧ expand p c.1 ≠ expand q c.1
  · rw [if_pos cut] at h
    let i := c.2.headD ""
    let a := expand p c.1
    let b := expand q c.1
    have left := both (both h).2
    have right := both left.2
    have active : branch c a b (s i) = true := by
      cases s i with
      | false => exact (both right.2).1
      | true => exact (both right.2).2
    have eq := single m (restrict i c.1 (s i) a) (restrict i c.1 (s i) b)
      (c.1,c.2.drop 1) member active s
    exact (expandEq p s c.1).symm.trans ((restored i c.1 a c.2 left.1 s).symm.trans
      (eq.trans ((restored i c.1 b c.2 right.1 s).trans (expandEq q s c.1))))
  · rw [if_neg cut] at h
    exact single m p q c member h s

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

-- Only the comparison against the independent specification uses the
-- split rule. Both readbacks and the diagram keep their original checks.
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
end ConeSplit
