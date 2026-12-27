import ConeIndex
namespace Scaled
open HDL

-- Compare a cheap tag before asking the kernel to reduce string equality.
-- A matching tag is never sufficient to use an equation.
def tagLookup (f : String → Term) : Program → String → Term
  | [], i => f i
  | (d,e)::rest, i =>
    if code i = code d then
      if i = d then instantiate (tagLookup f rest) e else tagLookup f rest i
    else tagLookup f rest i

theorem tagLookupEq (p r : Program) (f : String → Term) (s t : Values)
    (h : ∀ i, eval s (tagLookup f r i) = t i) (i : String) :
    eval s (tagLookup f (stack p r) i) = run p t i := by
  induction p generalizing r t with
  | nil => exact h i
  | cons net rest ih =>
    obtain ⟨d,e⟩ := net
    apply ih
    intro j
    rw [tagLookup]
    unfold put
    by_cases eq : j = d
    · subst j
      rw [if_pos rfl,if_pos rfl,if_pos rfl]
      exact instantiateEq _ _ _ h e
    · by_cases tag : code j = code d
      · rw [if_pos tag,if_neg eq,if_neg eq]; exact h j
      · rw [if_neg tag,if_neg eq]; exact h j

def expand (p : Program) := tagLookup Term.ref (stack p [])
theorem expandEq (p : Program) (s : Values) (i : String) :
    eval s (expand p i) = run p s i := tagLookupEq _ [] _ _ _ (fun _ => rfl) _

abbrev Cones := List (String × Names)
def selected (cs : Cones) := cs.map Prod.fst

-- A structural match needs no enumeration. Otherwise the untrusted support
-- must cover every read in BOTH expressions before we can restrict the split.
def compareOne (p q : Program) (c : String × Names) :=
  let a := expand p c.1
  let b := expand q c.1
  if a = b then true else
    decide (c.2.length ≤ 16) &&
    (reads c.2 a && (reads c.2 b && splitEq a b c.2 zero))

theorem localCorrect (p q : Program) (c : String × Names)
    (h : compareOne p q c = true) (s : Values) : run p s c.1 = run q s c.1 := by
  have ev := fun r => expandEq r s c.1
  rw [← ev p,← ev q]
  unfold compareOne at h
  dsimp only at h
  by_cases e : expand p c.1 = expand q c.1
  · rw [e]
  · rw [if_neg e] at h
    have rest := (both h).2
    obtain ⟨t,eq,_,ok⟩ := splitCorrect _ _ _ _ s (both (both rest).2).2
    exact (readsEq _ _ _ eq _ (both rest).1).trans
      (ok.trans (readsEq _ _ _ eq _ (both (both rest).2).1).symm)

def interfaceEq (a b : Module) :=
  fastSet code (inputs a) (inputs b) && fastSet code (outputs a) (outputs b)

def checkPair (cs : Cones) (a : Module) (p q : Program) :=
  included code (selected cs) (outputs a) && all (compareOne p q) cs

def SameOn (cs : Cones) (a b : Module) :=
  equalSet (inputs a) (inputs b) = true ∧ equalSet (outputs a) (outputs b) = true ∧
  subset (selected cs) (outputs a) = true ∧
  (∀ s, ∃ v, Solution a s v) ∧ (∀ s, ∃ w, Solution b s w) ∧
  ∀ s v w, Solution a s v → Solution b s w → Agree (selected cs) v w

theorem selectedMember (cs : Cones) (i : String) (h : i ∈ selected cs) :
    ∃ c, c ∈ cs ∧ c.1 = i := by
  induction cs with
  | nil => cases h
  | cons c rest ih =>
    cases h with
    | head => exact ⟨c,.head _,rfl⟩
    | tail _ tail =>
      obtain ⟨x,m,e⟩ := ih tail
      exact ⟨x,.tail _ m,e⟩

theorem observations (cs : Cones) (a b : Module) (p q : Program)
    (ha : scheduled a p = true) (hb : scheduled b q = true)
    (ports : interfaceEq a b = true) (h : checkPair cs a p q = true) :
    SameOn cs a b := by
  rw [scheduling] at ha hb
  rw [interfaceEq,sets,sets] at ports
  rw [checkPair,inclusion] at h
  refine ⟨(both ports).1,(both ports).2,(both h).1,fun s => ⟨_,total _ _ ha s⟩,
    fun s => ⟨_,total _ _ hb s⟩,?_⟩
  intro s v w sv sw i hi
  have ia := found _ _ (each (both h).1 i hi)
  have ib := found _ _ (each (both (both ports).2).1 i ia)
  obtain ⟨c,m,rfl⟩ := selectedMember _ _ hi
  exact (uniqueOutputs _ _ ha s v sv _ ia).symm.trans
    ((localCorrect _ _ c (each (both h).2 c m) s).trans
      (uniqueOutputs _ _ hb s w sw _ ib))

theorem promote (cs : Cones) (a b : Module) (ok : SameOn cs a b)
    (cov : subset (outputs a) (selected cs) = true) : Equivalent a b := by
  obtain ⟨ins,outs,_,ex1,ex2,h⟩ := ok
  exact ⟨ins,outs,ex1,ex2,fun s v w va wb i m => h s v w va wb i (found _ _ (each cov i m))⟩

set_option synthInstance.maxSize 10000

def scanned (a : Artifact) := decide (lex fuel (contents a.1) = some (a.2.1.map ascii))
def parsed (a : Artifact) :=
  decide ((scalar fuel).run a.2.1 = some (source a,[])) &&
  (decide ((source a).1 = (decoded a).1) &&
  (decide ((source a).2.1 = (decoded a).2.1) && interfaceEq (source a) (decoded a)))

def syntaxOK (a : Artifact) :=
  scanned a && (parsed a &&
    (scheduled (source a) (schedule a) && scheduled (decoded a) (order a)))

def parseOn (cs : Cones) (a : Artifact) :=
  Accepts (scalar fuel) (contents a.1) a.2.1 (source a) ∧
  (source a).1 = (decoded a).1 ∧ (source a).2.1 = (decoded a).2.1 ∧
  SameOn cs (source a) (decoded a)

theorem checked (cs : Cones) (a : Artifact) (base : syntaxOK a = true)
    (ok : checkPair cs (source a) (schedule a) (order a) = true) : parseOn cs a := by
  have rest := both (both base).2
  have parse := both rest.1
  have ident := both parse.2
  have ports := both ident.2
  exact ⟨sound _ _ _ _ fuel (of_decide_eq_true (both base).1) (of_decide_eq_true parse.1),
    of_decide_eq_true ident.1,of_decide_eq_true ports.1,
    observations _ _ _ _ _ (both rest.2).1 (both rest.2).2 ports.2 ok⟩

def refBase (a : Artifact) : Option Artifact → Bool
  | none => true
  | some r => syntaxOK r && interfaceEq (source r) (source a)

def base (b : Bundle) :=
  let a := b.2.2.1
  syntaxOK a && (scheduled b.2.1.1 b.2.1.2 &&
    (interfaceEq b.2.1.1 (source a) && refBase a b.2.2.2))

def refMatch (cs : Cones) (a : Artifact) : Option Artifact → Bool
  | none => true
  | some r => checkPair cs (source r) (schedule r) (order r) &&
    checkPair cs (source r) (schedule r) (schedule a)

def matchesOn (b : Bundle) (cs : Cones) :=
  let a := b.2.2.1
  checkPair cs (source a) (schedule a) (order a) &&
  (checkPair cs b.2.1.1 b.2.1.2 (schedule a) && refMatch cs a b.2.2.2)

def refOn (cs : Cones) (a : Artifact) : Option Artifact → Prop
  | none => True
  | some r => parseOn cs r ∧ SameOn cs (source r) (source a)

def VerifiedOn (b : Bundle) (cs : Cones) :=
  let a := b.2.2.1
  parseOn cs a ∧ SameOn cs b.2.1.1 (source a) ∧ refOn cs a b.2.2.2

theorem verified (b : Bundle) (cs : Cones) (ready : base b = true)
    (checkedOutputs : matchesOn b cs = true) : VerifiedOn b cs := by
  have left := both ready
  have right := both left.2
  have shaped := both right.2
  have pairs := both checkedOutputs
  have other := both pairs.2
  have orderA := (both (both (both left.1).2).2).1
  refine ⟨checked cs _ left.1 pairs.1,
    observations _ _ _ _ _ right.1 orderA shaped.1 other.1,?_⟩
  have ref := shaped.2
  have check := other.2
  cases e : b.2.2.2 with
  | none => exact True.intro
  | some r =>
    rw [e] at ref check
    have readyR := (both ref).1
    have orderR := (both (both (both readyR).2).2).1
    exact ⟨checked _ _ readyR (both check).1,
      observations _ _ _ _ _ orderR orderA (both ref).2 (both check).2⟩

def covers (b : Bundle) (cs : Cones) :=
  included code (outputs (source b.2.2.1)) (selected cs)

theorem closeArtifact (cs : Cones) (a : Artifact) (ok : parseOn cs a)
    (cov : subset (outputs (source a)) (selected cs) = true) : Valid a :=
  ⟨ok.1.1,ok.1.2,ok.2.1,ok.2.2.1,promote _ _ _ ok.2.2.2 cov⟩

theorem coverLeft (cs : Cones) (a b : Module) (ok : SameOn cs a b)
    (cov : subset (outputs b) (selected cs) = true) :
    subset (outputs a) (selected cs) = true := by
  have general (xs : Names) (h : subset xs (outputs b) = true) :
      subset xs (selected cs) = true := by
    induction xs with
    | nil => rfl
    | cons x xs ih =>
      change (has x _ && subset xs _) = true
      rw [show has x (selected cs) = true from
        each cov x (found _ _ (both h).1),ih (both h).2]; rfl
  exact general _ (both ok.2.1).1

-- Only complete coverage permits the original, all-output Verified claim.
theorem full (b : Bundle) (cs : Cones) (ok : VerifiedOn b cs)
    (cov : covers b cs = true) : Verified b := by
  rw [covers,inclusion] at cov
  refine ⟨closeArtifact _ _ ok.1 cov,
    promote _ _ _ ok.2.1 (coverLeft _ _ _ ok.2.1 cov),?_⟩
  have ref := ok.2.2
  cases e : b.2.2.2 with
  | none => exact True.intro
  | some r =>
    rw [e] at ref
    have covR := coverLeft _ _ _ ref.2 cov
    exact ⟨closeArtifact _ _ ref.1 covR,promote _ _ _ ref.2 covR⟩
end Scaled
