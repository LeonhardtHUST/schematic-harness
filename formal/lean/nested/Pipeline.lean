import IndexedOutputs
import SVTrace

namespace Pipeline
open HDL SV

-- State bits are identified by position in the trace. Primary inputs are
-- named at the external interface. No generated instance name is used.
inductive Bit where
  | input (port : String)
  | state (offset : Nat)

def Bit.read (q : Q) (s : Values) : Bit → Bool
  | .input x => s x
  | .state i => (q.get? i).getD false

structure Spec where
  feedback : List (Bit × Nat)
  taps : List Nat

-- All stages sample old Q. A low reset clears the entire chain, even
-- between edges. Outputs sample the updated state.
def sample (a : Spec) (q : Q) (e : Event) : Q × Q :=
  let next :=
    if !e.2.1 then a.feedback.map (fun _ => false)
    else if e.1 == some true then
      a.feedback.map (fun (x,i) => Bool.xor (x.read q e.2.2) (Bit.read q e.2.2 (.state i)))
    else q
  (next,a.taps.map (fun i => (next.get? i).getD false))

def chain (offset width stages : Nat) (port : String) (ascending := false) : Spec :=
  let feedback := (List.range (width * stages)).map fun i =>
    let x := if i < width then Bit.input (port ++ "_" ++ toString (if ascending then i else width-1-i))
             else Bit.state (offset + i - width)
    (x,offset + i)
  ⟨feedback, (List.range width).map (fun i => offset + width * (stages-1) + i)⟩

def tower (w : Nat) := chain 0 w 4 "data"
def rack (w : Nat) := chain 0 w 8 "data"
def panel (w : Nat) : Spec :=
  let a := chain 0 1 1 "flag"
  let b := chain 1 w 8 "data"
  let c := chain (1+w*8) 4 8 "aux" true
  ⟨a.feedback ++ b.feedback ++ c.feedback, a.taps ++ b.taps ++ c.taps⟩

abbrev Request := String × Nat

def contract (p : Request) : Spec :=
  if p.1 = "panel" then panel p.2 else
  if p.1 = "rack" then rack p.2 else
  if p.1 = "duo" then chain 0 p.2 2 "data" else
  if p.1 = "toggle" then chain 0 p.2 1 "data" else tower p.2

def pinout (p : Request) : List Group :=
  let data : Decl := ("data",some false,some (p.2-1,0))
  let out : Decl := ("out",some true,some (p.2-1,0))
  let rest := if p.1 = "panel" then
    [("flag",some false,some (0,0)),data,("aux",some false,some (0,3)),
     ("parity",some true,some (0,0)),out,("check",some true,some (3,0))]
    else [data,out]
  (("clk",some false,none) :: ("rst_n",some false,none) :: rest).map group

def InterfaceOK (p : Request) (m : Machine) : Prop :=
  ["toggle","duo","tower","rack","panel"].contains p.1 = true ∧
  decide (0 < p.2) = true ∧ m.2.1 = p.1 ∧ m.1.2.2.1 = [("W",p.2)] ∧
  m.1.2.2.2.1 = pinout p

-- Register names may have the same bucket. A binding wins only on
-- whole-name equality. The first matching register supplies its position.
open Scaled in
private def positions : List Reg → Nat → Tree (String × Nat)
  | [], _ => empty 8
  | r :: rs, n => Scaled.insert (r.1,n) (code r.1) (positions rs (n+1))

private def lookup (x : String) : Nat → Scaled.Tree (String × Nat) → Bit
  | _, .leaf xs =>
    match xs.lookup x with
    | some n => .state n
    | none => .input x
  | k, .fork l r => if k % 2 = 0 then lookup x (k/2) l else lookup x (k/2) r

private theorem absent (x : String) (k depth : Nat) :
    lookup x k (Scaled.empty depth) = .input x := by
  induction depth generalizing k with
  | zero => rfl
  | succ _ ih =>
    rw [Scaled.empty,lookup]
    by_cases e : k % 2 = 0
    · rw [if_pos e,ih]
    · rw [if_neg e,ih]

private theorem bind (x y : String) (n i j : Nat) (t : Scaled.Tree (String × Nat))
    (consistent : x = y → i = j) :
    lookup x i (Scaled.insert (y,n) j t) =
      if x = y then .state n else lookup x i t := by
  induction t generalizing i j with
  | leaf xs =>
    rw [Scaled.insert,lookup,lookup,List.lookup]
    by_cases h : x = y
    · subst y; rw [if_pos rfl,beq_self_eq_true]
    · have ne : (x == y) = false := by
        cases a : x == y with
        | false => rfl
        | true => exact False.elim (h (eq_of_beq a))
      rw [if_neg h,ne]
  | fork l r left right =>
    rw [Scaled.insert]
    by_cases a : j % 2 = 0 <;> by_cases b : i % 2 = 0
    · rw [if_pos a,lookup,lookup,if_pos b,if_pos b]
      exact left _ _ (fun h => congrArg (· / 2) (consistent h))
    · rw [if_pos a,lookup,lookup,if_neg b,if_neg b,if_neg]
      intro h; exact b (consistent h ▸ a)
    · rw [if_neg a,lookup,lookup,if_pos b,if_pos b,if_neg]
      intro h; exact a (consistent h ▸ b)
    · rw [if_neg a,lookup,lookup,if_neg b,if_neg b]
      exact right _ _ (fun h => congrArg (· / 2) (consistent h))

def locate (x : String) (rs : List Reg) := lookup x (Scaled.code x) (positions rs 0)

private theorem skipped (q : Q) (n : Nat) :
    (q.drop n).head? = q.get? n ∧ (q.drop n).drop 1 = q.drop (n+1) := by
  induction n generalizing q with
  | zero => cases q <;> exact ⟨rfl,rfl⟩
  | succ n ih =>
    cases q with
    | nil => exact ⟨rfl,rfl⟩
    | cons _ qs => exact ih qs

private theorem positioned (rs : List Reg) (x : String) (s : Values) (q : Q) (n : Nat) :
    (lookup x (Scaled.code x) (positions rs n)).read q s = seed s rs (q.drop n) x := by
  induction rs generalizing n with
  | nil => rw [positions,absent]; rfl
  | cons r rs ih =>
    rw [positions,bind _ _ _ _ _ _ (congrArg Scaled.code),seed,put]
    by_cases hit : x = r.1
    · rw [if_pos hit,if_pos hit,(skipped q n).1]; rfl
    · rw [if_neg hit,if_neg hit,ih,(skipped q n).2]

theorem seeded (rs : List Reg) (x : String) (s : Values) (q : Q) :
    (locate x rs).read q s = seed s rs q x := positioned _ _ _ _ 0

-- Reject an unrecognized operator or any extra term on the feedback path.
def tap (rs : List Reg) : Term → Option Nat
  | .ref x => do
    let .state i := locate x rs | none
    some i
  | _ => none

theorem readTap (rs : List Reg) (t : Term) (i : Nat)
    (h : tap rs t = some i) (q : Q) (s : Values) :
    eval (seed s rs q) t = (q.get? i).getD false := by
  unfold tap at h
  split at h
  · rename_i a
    cases ha : locate a rs with
    | input _ => rw [ha] at h; contradiction
    | state j =>
      rw [ha] at h
      cases h
      rw [eval,← seeded,ha]
      rfl
  · contradiction

private def feedback (rs : List Reg) : Term → Option (Bit × Nat)
  | .bin k (.ref x) y =>
    if k = 7 then (tap rs y).map (fun i => (locate x rs,i)) else none
  | _ => none

private theorem readFeedback (rs : List Reg) (t : Term) (x : Bit × Nat)
    (h : feedback rs t = some x) (q : Q) (s : Values) :
    eval (seed s rs q) t = Bool.xor (x.1.read q s) (Bit.read q s (.state x.2)) := by
  cases t with
  | bin k a b =>
    cases a with
    | ref id =>
      change (if k = 7 then (tap rs b).map (fun i => (locate id rs,i)) else none) = some x at h
      by_cases eq : k = 7
      · subst k
        rw [if_pos rfl] at h
        cases hb : tap rs b with
        | none => rw [hb] at h; contradiction
        | some i =>
          rw [hb] at h
          cases h
          rw [eval,eval,← seeded,readTap _ b _ hb]
          rfl
      · rw [if_neg eq] at h; contradiction
    | _ => contradiction
  | _ => contradiction

theorem signals {α : Type} {f : Term → Option α} {value : α → Bool}
    (s : Values) (p : Program)
    (ok : ∀ t x, f t = some x → eval s t = value x)
    (ns : Names) (xs : List α)
    (h : ns.map (fun n => f (Scaled.expand p n)) = xs.map some) :
    ns.map (run p s) = xs.map value := by
  induction ns generalizing xs with
  | nil => cases xs <;> first | rfl | contradiction
  | cons n ns ih =>
    cases xs with
    | nil => contradiction
    | cons x xs =>
      rw [List.map,List.map] at h
      have a := List.cons.inj h
      rw [List.map,List.map,ih _ a.2,← ok _ x a.1,Scaled.expandBuild]
      rw [buildEq p Term.ref s s (fun _ => rfl)]

def Matches (a : Spec) (m : Interface) (p : Program) :=
  m.1 = ("clk",true,"rst_n",false,true) ∧
  m.2.1.map (fun r => r.2.2) = a.feedback.map (fun _ => false) ∧
  (drivers m).map (fun n => feedback m.2.1 (Scaled.expand p n)) = a.feedback.map some ∧
  (observed m).map (fun n => tap m.2.1 (Scaled.expand p n)) = a.taps.map some

theorem one (a : Spec) (m : Interface) (p : Program) (h : Matches a m p)
    (q : Q) (e : Event) : step m p q e = sample a q e := by
  obtain ⟨ctl,clear,d,ys⟩ := h
  have next := signals (seed e.2.2 m.2.1 q) p
    (f := feedback m.2.1)
    (value := fun (x,i) => Bool.xor (x.read q e.2.2) (Bit.read q e.2.2 (.state i)))
    (fun t x r => readFeedback _ t x r _ _) _ _ d
  have last := signals (seed e.2.2 m.2.1 (update m p q e)) p
    (f := tap m.2.1)
    (value := fun i => ((update m p q e).get? i).getD false)
    (fun t x r => readTap _ t x r _ _) _ _ ys
  unfold step
  dsimp only
  rw [last]
  unfold update sample
  dsimp only
  rw [ctl,clear,next]
  cases e.2.1 <;> cases e.1 == some true <;> rfl

theorem traces (a : Spec) (m : Interface) (p : Program) (h : Matches a m p)
    (q : Q) (es : List Event) :
    Sequential.trace (step m p) q es = Sequential.trace (sample a) q es :=
  Sequential.traceEq _ _ (one _ _ _ h) _ _

end Pipeline
