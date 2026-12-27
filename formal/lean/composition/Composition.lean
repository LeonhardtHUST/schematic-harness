import Hierarchy

open HDL SV
namespace Composition

def privateQ (i : Part) := i.body.1.2.1.map fun r => resolve i r.1

def separated (d : Design) :=
  all (fun i => all (fun j => i.name == j.name ||
    all (fun q => !has q (privateQ j)) (privateQ i)) d.parts) d.parts

theorem isolated (d : Design) (h : separated d = true) (i j : Part)
    (a : i ∈ d.parts) (b : j ∈ d.parts) (neq : i.name ≠ j.name)
    (q : String) (m : q ∈ privateQ i) : q ∉ privateQ j := by
  have chk := each (each h i a) j b
  change (i.name == j.name || all (fun q => !has q (privateQ j)) (privateQ i)) = true at chk
  have no : (i.name == j.name) = false := by
    cases e : i.name == j.name with
    | true => exact False.elim (neq (eq_of_beq e))
    | false => rfl
  rw [no] at chk
  have seen := each (f := fun q => !has q (privateQ j)) chk q m
  intro n
  change (!has q (privateQ j)) = true at seen
  rw [listed _ _ n] at seen
  contradiction

-- Check the original, unrenamed module equations in each instance's own
-- view of the common net valuation. This also describes feedback via Q.
def localView (i : Part) (s : Values) : Values := fun n => s (resolve i n)

def Solves (d : Design) (start s : Values) :=
  Agree (inputs (expand d).2) start s ∧
  ∀ i, i ∈ d.parts → Satisfies (equations i.body.2) (localView i s)

theorem changeView (i : Part) (s : Values) (e : Term) :
    eval s (relabel (resolve i) e) = eval (localView i s) e := by
  induction e with
  | ref id => rfl
  | bit b => rfl
  | inv _ ih => exact congrArg Bool.not ih
  | bin k a b x y => rw [relabel,eval,x,y,eval]
  | mux a b c x y z => rw [relabel,eval,x,y,z,eval]

theorem localEq (i : Part) (s : Values) (p : Program) :
    Satisfies (p.map (liftNet i)) s ↔ Satisfies p (localView i s) := by
  induction p with
  | nil => exact Iff.intro (fun _ _ h => by cases h) (fun _ _ h => by cases h)
  | cons n ns ih =>
    constructor
    · intro h e he
      cases he with
      | head =>
        exact (h (liftNet i n) (.head _)).trans (changeView i s n.2)
      | tail _ m => exact ih.mp (fun x hx => h _ (.tail _ hx)) e m
    · intro h e he
      cases he with
      | head => exact (h n (.head _)).trans (changeView i s n.2).symm
      | tail _ m => exact ih.mpr (fun x hx => h _ (.tail _ hx)) e m

theorem together (p q : Program) (s : Values) :
    Satisfies (p ++ q) s ↔ Satisfies p s ∧ Satisfies q s := by
  induction p with
  | nil =>
    exact Iff.intro (fun h => ⟨(fun _ m => by cases m),h⟩) (fun h => h.2)
  | cons n ns ih =>
    constructor
    · intro h
      obtain ⟨u,v⟩ := ih.mp (fun x hx => h _ (.tail _ hx))
      refine ⟨?_,v⟩
      intro e he
      cases he with
      | head => exact h n (.head _)
      | tail _ m => exact u _ m
    · intro h e he
      cases he with
      | head => exact h.1 n (.head _)
      | tail _ m => exact ih.mpr ⟨fun x hx => h.1 _ (.tail _ hx),h.2⟩ e m

theorem composeEq (is : List Part) (s : Values) :
    Satisfies (driversOf is) s ↔
    ∀ i, i ∈ is → Satisfies (equations i.body.2) (localView i s) := by
  induction is with
  | nil => exact Iff.intro (fun _ _ h => by cases h) (fun _ _ h => by cases h)
  | cons i is ih =>
    constructor
    · intro h j hj
      obtain ⟨u,v⟩ := (together _ (driversOf is) s).mp h
      cases hj with
      | head => exact (localEq _ _ _).mp u
      | tail _ m => exact ih.mp v j m
    · intro h
      exact (together _ (driversOf is) s).mpr
        ⟨(localEq _ _ _).mpr (h i (.head _)),ih.mpr (fun x hx => h _ (.tail _ hx))⟩

theorem solutions (d : Design) (start s : Values) :
    Solution (expand d).2 start s ↔ Solves d start s :=
  Iff.intro (fun h => ⟨h.1,(composeEq d.parts _).mp h.2⟩)
    (fun h => ⟨h.1,(composeEq d.parts _).mpr h.2⟩)

-- Every leaf reads its own reset values and computes its own D bits from
-- the *same* old valuation. No intermediate update is visible to a sibling.
def collect (read : Part → Reg → Bool) : List Part → Q
  | [] => []
  | i :: is => i.body.1.2.1.map (read i) ++ collect read is

def sample (d : Design) (q : Q) (e : Event) (s : Values) : Q :=
  let clk := e.1 == some d.ctl.2.1
  let reset := e.2.1 == d.ctl.2.2.2.1
  if reset && (clk || d.ctl.2.2.2.2) then collect (fun _ r => r.2.2) d.parts
  else if clk then collect (fun i r => localView i s r.2.1) d.parts
  else q

def initial (d : Design) (q : Q) (e : Event) := seed e.2.2 (registers d.parts) q

def EventStep (d : Design) (q : Q) (e : Event) (out : Q × Q) :=
  ∃ old new, Solves d (initial d q e) old ∧ out.1 = sample d q e old ∧
    Solves d (initial d out.1 e) new ∧ out.2 = (observed (expand d).1).map new

def History (d : Design) : Q → List Event → List (Q × Q) → Prop
  | _, [], [] => True
  | q, e :: es, x :: xs => EventStep d q e x ∧ History d x.1 es xs
  | _, _, _ => False

theorem appendMap (f : α → β) (xs ys : List α) :
    (xs ++ ys).map f = xs.map f ++ ys.map f := by
  induction xs with
  | nil => rfl
  | cons x xs ih => exact congrArg (List.cons (f x)) ih

theorem mapTwice (f : α → β) (g : β → γ) (xs : List α) :
    (xs.map f).map g = xs.map (fun x => g (f x)) := by
  induction xs with
  | nil => rfl
  | cons x xs ih => exact congrArg (List.cons (g (f x))) ih

theorem gathered (is : List Part) (f : Reg → Bool) :
    collect (fun i r => f (reg i r)) is = (registers is).map f := by
  induction is with
  | nil => rfl
  | cons i is ih => rw [collect,registers,appendMap,mapTwice,ih]

theorem project (m : HDL.Module) (p : Program) (cert : certified m p = true)
    (start s : Values) (h : Solution m start s) (names : Names)
    (sub : subset names (outputs m) = true) : names.map s = names.map (run p start) := by
  induction names with
  | nil => rfl
  | cons n ns ih =>
    rw [List.map,List.map,ih (both sub).2,uniqueOutputs _ _ cert _ _ h n (found _ _ (both sub).1)]

theorem sampled (d : Design) (p : Program) (cert : certified (expand d).2 p = true)
    (cov : covers (expand d).1 (expand d).2 = true) (q : Q) (e : Event) (s : Values)
    (h : Solves d (initial d q e) s) : sample d q e s = update (expand d).1 p q e := by
  have ts : collect (fun _ r => r.2.2) d.parts = (registers d.parts).map (fun r => r.2.2) :=
    gathered d.parts (fun r => r.2.2)
  have ds : collect (fun i r => localView i s r.2.1) d.parts =
      (drivers (expand d).1).map s := by
    unfold drivers
    rw [mapTwice]
    exact gathered d.parts (fun r => s r.2.1)
  have hs := (solutions _ _ _).mpr h
  unfold sample update
  dsimp only
  rw [ts,ds,project _ _ cert _ _ hs _ (both cov).1]
  rfl

theorem simultaneous (d : Design) (p : Program) (cert : certified (expand d).2 p = true)
    (cov : covers (expand d).1 (expand d).2 = true) (q : Q) (e : Event) (out : Q × Q) :
    EventStep d q e out ↔ out = step (expand d).1 p q e := by
  constructor
  · rintro ⟨s,t,hs,next,ht,ys⟩
    have hn := next.trans (sampled d p cert cov q e _ hs)
    have hy := ys.trans (project _ _ cert _ _ ((solutions _ _ _).mpr ht) _ (both cov).2)
    unfold initial at hy
    rw [hn] at hy
    exact Prod.ext hn hy
  · intro eq
    subst out
    have old := (solutions d (initial d q e) _).mp (total _ _ cert _)
    exact ⟨_,_,old,(sampled d p cert cov q e _ old).symm,
      (solutions d _ _).mp (total _ _ cert _),rfl⟩

theorem traces (d : Design) (p : Program) (cert : certified (expand d).2 p = true)
    (cov : covers (expand d).1 (expand d).2 = true)
    (q : Q) (es : List Event) (xs : List (Q × Q)) :
    History d q es xs ↔ xs = Sequential.trace (step (expand d).1 p) q es := by
  induction es generalizing q xs with
  | nil =>
    cases xs with
    | nil => exact Iff.intro (fun _ => rfl) (fun _ => True.intro)
    | cons x xs => exact Iff.intro (fun h => by contradiction) (fun h => by contradiction)
  | cons e es ih =>
    cases xs with
    | nil => exact Iff.intro (fun h => by contradiction) (fun h => by contradiction)
    | cons x xs =>
      constructor
      · intro h
        have first := (simultaneous d p cert cov q e x).mp h.1
        have rest := (ih x.1 xs).mp h.2
        rw [first] at rest
        rw [Sequential.trace,first,rest]
      · intro h
        have eq := List.cons.inj h
        exact ⟨(simultaneous d p cert cov q e x).mpr eq.1,
          (ih x.1 xs).mpr (by rw [eq.1]; exact eq.2)⟩

end Composition
