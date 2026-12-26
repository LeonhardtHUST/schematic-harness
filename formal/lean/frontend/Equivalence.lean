import Equations
namespace HDL

-- Translate a named circuit into Boolean expressions. Both an inverter on
-- AND/OR and a primitive NAND/NOR have the same normal form. A conditional
-- becomes a disjunction of disjoint, gated arms.
def norm (k : Nat) (a b : Term) : Term :=
  if k = 4 then .inv (.bin 3 a b)
  else if k = 6 then .inv (.bin 5 a b)
  else .bin k a b

def instantiate (f : String → Term) : Term → Term
  | .ref i => f i
  | .bit b => .bit b
  | .inv e => .inv (instantiate f e)
  | .bin k a b => norm k (instantiate f a) (instantiate f b)
  | .mux a b c => .bin 5 (.bin 3 (instantiate f a) (instantiate f b))
      (.bin 3 (.inv (instantiate f a)) (instantiate f c))

theorem normEq (k : Nat) (a b : Term) (s : Values) :
    eval s (norm k a b) = op k (eval s a) (eval s b) := by
  unfold norm
  by_cases e : k = 4
  · subst k; rfl
  · rw [if_neg e]
    by_cases h : k = 6
    · subst k; rfl
    · rw [if_neg h]; rfl

theorem instantiateEq (f : String → Term) (s t : Values) (h : ∀ i, eval s (f i) = t i)
    (e : Term) : eval s (instantiate f e) = eval t e := by
  induction e with
  | ref i => exact h i
  | bit b => rfl
  | inv _ ih => exact congrArg Bool.not ih
  | bin k a b ha hb => rw [instantiate,normEq,ha,hb,eval]
  | mux a b c ha hb hc =>
    rw [instantiate,eval,eval,eval,eval,ha,hb,hc,eval]
    cases eval t a <;> cases eval t b <;> cases eval t c <;> rfl

-- Retain a list of equations in reverse topological order. Only unfold an
-- expression at the point where a live consumer reads it. In particular,
-- the kernel never duplicates the entire substitution for every dead gate.
def stack : Program → Program → Program
  | [], r => r
  | g :: rest, r => stack rest (g::r)

def lookup (f : String → Term) : Program → String → Term
  | [], i => f i
  | (d,e) :: rest, i =>
    if i = d then instantiate (lookup f rest) e else lookup f rest i

def build (p : Program) (f : String → Term) := lookup f (stack p [])

theorem stackEq (p r : Program) (f : String → Term) (s t : Values)
    (h : ∀ i, eval s (lookup f r i) = t i) (i : String) :
    eval s (lookup f (stack p r) i) = run p t i := by
  induction p generalizing r t with
  | nil => exact h i
  | cons net rest ih =>
    obtain ⟨d,e⟩ := net
    apply ih
    intro j
    rw [lookup]
    unfold put
    by_cases eq : j = d
    · rw [if_pos eq,if_pos eq]
      exact instantiateEq _ _ _ h e
    · rw [if_neg eq,if_neg eq]; exact h j

theorem buildEq (p : Program) (f : String → Term) (s t : Values)
    (h : ∀ i, eval s (f i) = t i) (i : String) : eval s (build p f i) = run p t i :=
  stackEq p [] f s t h i

-- If structurally different, split on variables from the common input
-- interface. Each leaf is a checked equality under a partial valuation.
def zero : Values := fun _ => false
def splitEq (a b : Term) : Names → Values → Bool
  | [], s => decide (eval s a = eval s b)
  | x::xs, s => splitEq a b xs (put s x false) && splitEq a b xs (put s x true)

theorem splitCorrect (a b : Term) (ns : Names) (v s : Values)
    (h : splitEq a b ns v = true) :
    ∃ t, Agree ns s t ∧ (∀ i, v i = s i → s i = t i) ∧ eval t a = eval t b := by
  induction ns generalizing v with
  | nil =>
    exact ⟨v,(fun _ m => by cases m), fun _ e => e.symm, of_decide_eq_true h⟩
  | cons i ns ih =>
    have next : splitEq a b ns (put v i (s i)) = true := by
      cases s i with
      | true => exact (both h).2
      | false => exact (both h).1
    obtain ⟨t,m,g,e⟩ := ih _ next
    refine ⟨t,?_,?_,e⟩
    · intro j hj
      cases hj with
      | head => exact g _ (if_pos rfl)
      | tail _ k => exact m j k
    · intro j hj
      apply g
      by_cases eq : j = i
      · subst j; exact if_pos rfl
      · exact (if_neg eq).trans hj

def outputsMatch (ns : Names) (p q : Program) (i : String) : Bool :=
  let a := build p Term.ref i
  let b := build q Term.ref i
  if a = b then true else if ns.length ≤ 16 then splitEq a b ns zero else false

def same (a b : Module) (p q : Program) :=
  certified a p && (certified b q &&
    (equalSet (inputs a) (inputs b) && (equalSet (outputs a) (outputs b) &&
      all (outputsMatch (inputs a) p q) (outputs a))))

def Equivalent (a b : Module) :=
  equalSet (inputs a) (inputs b) = true ∧ equalSet (outputs a) (outputs b) = true ∧
  (∀ s, ∃ v, Solution a s v) ∧ (∀ s, ∃ w, Solution b s w) ∧
  ∀ s v w, Solution a s v → Solution b s w → Agree (outputs a) v w

theorem sameCorrect (a b : Module) (p q : Program) (h : same a b p q = true) :
    Equivalent a b := by
  have ca := (both h).1
  have cb := (both (both h).2).1
  have rest := (both (both h).2).2
  have ins := (both rest).1
  have outs := (both (both rest).2).1
  refine ⟨ins,outs,fun s => ⟨_,total a p ca s⟩,fun s => ⟨_,total b q cb s⟩,?_⟩
  intro s v w va wb i hi
  have hj := found i _ (each (both outs).1 i hi)
  have check := each (both (both rest).2).2 i hi
  change outputsMatch (inputs a) p q i = true at check
  unfold outputsMatch at check
  dsimp only at check
  have point : ∃ t, Agree (inputs a) s t ∧ eval t (build p Term.ref i) =
      eval t (build q Term.ref i) := by
    by_cases eq : build p Term.ref i = build q Term.ref i
    · exact ⟨s,fun _ _ => rfl,congrArg (eval s) eq⟩
    · rw [if_neg eq] at check
      by_cases bound : (inputs a).length ≤ 16
      · rw [if_pos bound] at check
        obtain ⟨t,hst,_,e⟩ := splitCorrect _ _ _ _ s check
        exact ⟨t,hst,e⟩
      · rw [if_neg bound] at check; contradiction
  obtain ⟨t,hst,eq⟩ := point
  have left : Solution a t v := ⟨fun j m => (hst j m).symm.trans (va.1 j m),va.2⟩
  have right : Solution b t w :=
    ⟨fun j m => (hst j (found _ _ (each (both ins).2 j m))).symm.trans (wb.1 j m),wb.2⟩
  have ev := fun r => buildEq r Term.ref t t (fun _ => rfl) i
  exact (uniqueOutputs _ _ ca _ _ left i hi).symm.trans
    ((ev p).symm.trans (eq.trans ((ev q).trans (uniqueOutputs _ _ cb _ _ right i hj))))

end HDL
