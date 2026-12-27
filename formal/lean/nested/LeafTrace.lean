import Nested

open HDL SV Composition
namespace Nested

-- A leaf sees its parent's valuation through port bindings. For a branch
-- recurse through that view, never through the expanded shell equations.
def Solves : Forest → Values → Prop
  | .nil, _ => True
  | .leaf i rest, s =>
    Satisfies (equations i.body.2) (localView i s) ∧ Solves rest s
  | .branch i inner rest, s =>
    Solves inner (localView i s) ∧ Solves rest s

def flatten : Forest → Program
  | .nil => []
  | .leaf i rest => (equations i.body.2).map (liftNet i) ++ flatten rest
  | .branch i inner rest => (flatten inner).map (liftNet i) ++ flatten rest

theorem connections (t : Forest) (s : Values) :
    Satisfies (flatten t) s ↔ Solves t s := by
  induction t generalizing s with
  | nil =>
    exact ⟨fun _ => True.intro, fun _ _ h => by cases h⟩
  | leaf i rest ih =>
    rw [flatten,Solves]
    exact (together _ _ s).trans (and_congr (localEq _ _ _) (ih s))
  | branch i inner rest sub ih =>
    rw [flatten,Solves]
    exact (together _ _ s).trans (and_congr ((localEq _ _ _).trans (sub _)) (ih s))

-- Compose the state/clock substitutions from the inside out. The path
-- uses dots for instance identity. The physical state labels use __.
structure Bank where
  path : String
  ctrl : Control
  regs : List Reg

def liftBank (i : Part) (b : Bank) : Bank :=
  let (clk,rising,rst,active,async) := b.ctrl
  ⟨i.name ++ "." ++ b.path,(resolve i clk,rising,resolve i rst,active,async),
    b.regs.map (reg i)⟩

def banks : Forest → List Bank
  | .nil => []
  | .leaf i rest =>
    ⟨i.name,controlOf i,i.body.1.2.1.map (reg i)⟩ :: banks rest
  | .branch i inner rest => (banks inner).map (liftBank i) ++ banks rest

def keys (b : Bank) := b.regs.map Prod.fst

def separated (bs : List Bank) := all (fun i => all (fun j =>
  i.path == j.path || all (fun q => !has q (keys j)) (keys i)) bs) bs

theorem isolated (bs : List Bank) (h : separated bs = true) (i j : Bank)
    (a : i ∈ bs) (b : j ∈ bs) (neq : i.path ≠ j.path)
    (q : String) (m : q ∈ keys i) : q ∉ keys j := by
  have chk := each (each h i a) j b
  change (i.path == j.path || all (fun x => !has x (keys j)) (keys i)) = true at chk
  have diff : (i.path == j.path) = false := by
    cases e : i.path == j.path with
    | true => exact False.elim (neq (eq_of_beq e))
    | false => rfl
  rw [diff] at chk
  have no := each (f := fun x => !has x (keys j)) chk q m
  intro n
  change (!has q (keys j)) = true at no
  rw [listed _ _ n] at no
  contradiction

def regs (t : Forest) := (banks t).bind Bank.regs

def sample (t : Forest) (ctl : Control) (q : Q) (e : Event) (s : Values) :=
  let edge := e.1 == some ctl.2.1
  let reset := e.2.1 == ctl.2.2.2.1
  if reset && (edge || ctl.2.2.2.2) then (regs t).map fun r => r.2.2
  else if edge then (regs t).map fun r => s r.2.1
  else q

def Inputs (t : Forest) (d : Design) (q : Q) (e : Event) (s : Values) :=
  Agree (inputs (expand d).2) (seed e.2.2 (regs t) q) s ∧ Solves t s

def EventStep (t : Forest) (d : Design) (q : Q) (e : Event) (out : Q × Q) :=
  ∃ old new, Inputs t d q e old ∧ out.1 = sample t d.ctl q e old ∧
    Inputs t d out.1 e new ∧ out.2 = (observed (expand d).1).map new

def History (t : Forest) (d : Design) : Q → List Event → List (Q × Q) → Prop
  | _, [], [] => True
  | q, e :: es, x :: xs => EventStep t d q e x ∧ History t d x.1 es xs
  | _, _, _ => False

def Mirrors (t : Forest) (d : Design) :=
  flatten t = driversOf d.parts ∧ regs t = registers d.parts

theorem network (t : Forest) (d : Design) (h : Mirrors t d)
    (q : Q) (e : Event) (s : Values) :
    Inputs t d q e s ↔ Composition.Solves d (initial d q e) s := by
  rw [Inputs,h.2]
  have w := (connections t s).symm
  rw [h.1] at w
  exact (and_congr Iff.rfl w).trans (solutions _ _ _)

theorem sampled (t : Forest) (d : Design) (h : Mirrors t d)
    (q : Q) (e : Event) (s : Values) : sample t d.ctl q e s = Composition.sample d q e s := by
  unfold sample Composition.sample
  rw [h.2,← gathered d.parts (fun r => r.2.2),← gathered d.parts (fun r => s r.2.1)]
  rfl

theorem simultaneous (t : Forest) (d : Design) (h : Mirrors t d)
    (q : Q) (e : Event) (x : Q × Q) : EventStep t d q e x ↔ Composition.EventStep d q e x := by
  constructor
  · rintro ⟨old,new,start,next,after,ys⟩
    exact ⟨old,new,(network _ _ h _ _ _).mp start,next.trans (sampled _ _ h _ _ old),
      (network _ _ h _ _ _).mp after,ys⟩
  · rintro ⟨old,new,start,next,after,ys⟩
    exact ⟨old,new,(network _ _ h _ _ _).mpr start,next.trans (sampled _ _ h _ _ old).symm,
      (network _ _ h _ _ _).mpr after,ys⟩

theorem histories (t : Forest) (d : Design) (h : Mirrors t d)
    (q : Q) (es : List Event) (xs : List (Q × Q)) :
    History t d q es xs ↔ Composition.History d q es xs := by
  induction es generalizing q xs with
  | nil => cases xs <;> exact Iff.rfl
  | cons e es ih =>
    cases xs with
    | nil => exact Iff.rfl
    | cons x xs =>
      rw [History,Composition.History]
      exact and_congr (simultaneous _ _ h _ _ _) (ih x.1 xs)

end Nested
