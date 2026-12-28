import ConeIndex
namespace Scaled
open HDL

-- Build a persistent map of expanded terms in topological order. The
-- bucket only narrows the search. A key must still match the complete name.
def find (i : String) : Program → Term
  | [] => .ref i
  | (d,e)::rest => if i = d then e else find i rest

def fetch (i : String) : Nat → Tree Net → Term
  | _, .leaf xs => find i xs
  | k, .fork l r => if k % 2 = 0 then fetch i (k/2) l else fetch i (k/2) r

def resolve (t : Tree Net) (i : String) := fetch i (code i) t

theorem store (t : Tree Net) (d : String) (e : Term) (k : Nat) :
    fetch d k (insert (d,e) k t) = e := by
  induction t generalizing k with
  | leaf xs =>
    rw [insert,fetch,find,if_pos rfl]
  | fork l r hl hr =>
    by_cases bit : k % 2 = 0
    · rw [insert,if_pos bit,fetch,if_pos bit]; exact hl _
    · rw [insert,if_neg bit,fetch,if_neg bit]; exact hr _

theorem preserve (t : Tree Net) (i d : String) (e : Term) (k j : Nat) (ne : i ≠ d) :
    fetch i k (insert (d,e) j t) = fetch i k t := by
  induction t generalizing k j with
  | leaf xs =>
    rw [insert,fetch,fetch,find,if_neg ne]
  | fork l r hl hr =>
    by_cases b : j % 2 = 0
    · rw [insert,if_pos b,fetch,fetch]
      by_cases a : k % 2 = 0
      · rw [if_pos a,if_pos a]; exact hl _ _
      · rw [if_neg a,if_neg a]
    · rw [insert,if_neg b,fetch,fetch]
      by_cases a : k % 2 = 0
      · rw [if_pos a,if_pos a]
      · rw [if_neg a,if_neg a]; exact hr _ _

theorem emptyRef (i : String) (k depth : Nat) :
    fetch i k (empty depth) = Term.ref i := by
  induction depth generalizing k with
  | zero => rfl
  | succ _ ih =>
    rw [empty,fetch]
    by_cases bit : k % 2 = 0
    · rw [if_pos bit,ih]
    · rw [if_neg bit,ih]

def terms : Program → Tree Net → Tree Net
  | [], t => t
  | (d,e)::p,t => terms p (insert (d,instantiate (resolve t) e) (code d) t)

theorem termsEq (p : Program) (t : Tree Net) (s v : Values)
    (h : ∀ i, eval s (resolve t i) = v i) (i : String) :
    eval s (resolve (terms p t) i) = run p v i := by
  induction p generalizing t v with
  | nil => exact h i
  | cons g rest ih =>
    obtain ⟨d,e⟩ := g
    rw [terms,run]
    apply ih
    intro j
    rw [resolve,put]
    by_cases eq : j = d
    · subst j
      rw [if_pos rfl,store]
      exact instantiateEq _ _ _ h e
    · rw [if_neg eq,preserve _ _ _ _ _ _ eq]; exact h j

def expand (p : Program) := resolve (terms p (empty 8))
theorem expandEq (p : Program) (s : Values) (i : String) :
    eval s (expand p i) = run p s i := termsEq _ _ _ s (fun j => by rw [resolve,emptyRef,eval]) _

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
  if a.2.1 = b.2.1 then true else
    fastSet code (inputs a) (inputs b) && fastSet code (outputs a) (outputs b)

private theorem reflSet (xs : Names) : equalSet xs xs = true := by
  rw [equalSet,mkSubset xs xs (fun _ m => m)]; rfl

private theorem portsEq (a b : Module) : interfaceEq a b =
    (equalSet (inputs a) (inputs b) && equalSet (outputs a) (outputs b)) := by
  unfold interfaceEq
  by_cases h : a.2.1 = b.2.1
  · rw [if_pos h]
    have i : inputs a = inputs b := by unfold inputs; rw [h]
    have o : outputs a = outputs b := by unfold outputs; rw [h]
    rw [i,o,reflSet,reflSet]; rfl
  · rw [if_neg h,sets,sets]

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
  rw [portsEq] at ports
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
