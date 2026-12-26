import Scalar

namespace HDL
abbrev Values := String → Bool
abbrev Program := List Net
abbrev Names := List String

def op : Nat → Bool → Bool → Bool
  | 3 => Bool.and
  | 4 => fun a b => !(a && b)
  | 5 => Bool.or
  | 6 => fun a b => !(a || b)
  | _ => Bool.xor

def eval (s : Values) : Term → Bool
  | .ref id => s id
  | .bit b => b
  | .inv e => !(eval s e)
  | .bin k a b => op k (eval s a) (eval s b)
  | .mux a b c => if eval s a then eval s b else eval s c

def both {p q : Bool} (h : (p && q) = true) : p = true ∧ q = true := by
  cases p <;> cases q <;> first | contradiction | exact ⟨rfl,rfl⟩

def has [DecidableEq α] (x : α) : List α → Bool
  | [] => false
  | h :: t => if x = h then true else has x t

theorem found [DecidableEq α] (x : α) (xs : List α) (h : has x xs = true) : x ∈ xs := by
  induction xs with
  | nil => contradiction
  | cons y ys ih =>
    rw [has] at h
    by_cases eq : x = y
    · subst x; exact .head _
    · rw [if_neg eq] at h; exact .tail _ (ih h)

theorem listed [DecidableEq α] (x : α) (xs : List α) (h : x ∈ xs) : has x xs = true := by
  induction xs with
  | nil => cases h
  | cons y ys ih =>
    rw [has]
    cases h with
    | head => exact if_pos rfl
    | tail _ m =>
      by_cases eq : x = y
      · rw [if_pos eq]
      · rw [if_neg eq]; exact ih m

def all (f : α → Bool) : List α → Bool
  | [] => true
  | a :: as => f a && all f as

theorem each {f : α → Bool} {xs : List α} (h : all f xs = true) (a : α) (m : a ∈ xs) :
    f a = true := by
  induction xs with
  | nil => cases m
  | cons x xs ih =>
    cases m with
    | head => exact (both h).1
    | tail _ mem => exact ih (both h).2 mem

def subset [DecidableEq α] (xs ys : List α) := all (has · ys) xs
def equalSet [DecidableEq α] (xs ys : List α) := subset xs ys && subset ys xs

def Agree (names : Names) (s t : Values) := ∀ a, a ∈ names → s a = t a
def Satisfies (p : Program) (s : Values) := ∀ e, e ∈ p → s e.1 = eval s e.2

theorem transport (p q : Program) (h : subset p q = true) (s : Values)
    (g : Satisfies q s) : Satisfies p s := by
  intro e he
  exact g _ (found e q (each h e he))

def reads (ns : Names) : Term → Bool
  | .ref id => has id ns
  | .bit _ => true
  | .inv t => reads ns t
  | .bin _ a b => reads ns a && reads ns b
  | .mux a b c => reads ns a && (reads ns b && reads ns c)

theorem readsEq (ns : Names) (s t : Values) (h : Agree ns s t)
    (e : Term) (r : reads ns e = true) : eval s e = eval t e := by
  induction e with
  | ref id => exact h _ (found id _ r)
  | bit _ => rfl
  | inv _ ih => exact congrArg Bool.not (ih r)
  | bin k a b l g => rw [eval, eval, l (both r).1, g (both r).2]
  | mux a b c ha hb hc =>
    rw [eval,eval,ha (both r).1,hb (both (both r).2).1,hc (both (both r).2).2]

def good (ns : Names) : Program → Bool
  | [] => true
  | (d,e) :: rest => !has d ns && (reads ns e && good (d::ns) rest)

def put (s : String → α) (d : String) (x : α) := fun i => if i = d then x else s i

def run : Program → Values → Values
  | [], s => s
  | (d,e) :: rest, s => run rest (put s d (eval s e))

-- Wires in the bound set cannot be overwritten by a later assignment.
theorem preserves (ns : Names) (p : Program) (h : good ns p = true) (s : Values) :
    Agree ns (run p s) s := by
  induction p generalizing ns s with
  | nil => exact fun _ _ => rfl
  | cons entry rest ih =>
    obtain ⟨d,e⟩ := entry
    intro i hi
    have neq : i ≠ d := by
      intro eq
      subst i
      have no := (both h).1
      rw [listed d ns hi] at no
      contradiction
    exact (ih (d::ns) (both (both h).2).2 (put s d (eval s e)) i (.tail _ hi)).trans
      (if_neg neq)

theorem realizes (ns : Names) (p : Program) (h : good ns p = true) (s : Values) :
    Satisfies p (run p s) := by
  induction p generalizing ns s with
  | nil => intro e he; cases he
  | cons entry rest ih =>
    obtain ⟨d,e⟩ := entry
    intro i hi
    cases hi with
    | tail _ m => exact ih (d::ns) (both (both h).2).2 (put s d (eval s e)) i m
    | head =>
      have stable := preserves (d::ns) rest (both (both h).2).2 (put s d (eval s e))
      have here : run ((d,e)::rest) s d = eval s e := (stable d (.head _)).trans (if_pos rfl)
      exact here.trans (readsEq _ _ _ (preserves ns _ h s) e (both (both h).2).1).symm

def after (ns : Names) : Program → Names
  | [] => ns
  | (d,_) :: rest => after (d::ns) rest

theorem determined (ns : Names) (p : Program) (h : good ns p = true) (s t : Values)
    (init : Agree ns s t) (sat : Satisfies p t) : Agree (after ns p) (run p s) t := by
  induction p generalizing ns s with
  | nil => exact init
  | cons entry rest ih =>
    obtain ⟨d,e⟩ := entry
    apply ih (d::ns) (both (both h).2).2 (put s d (eval s e))
    · intro i m
      by_cases eq : i = d
      · subst i
        exact (if_pos rfl).trans ((readsEq _ _ _ init e (both (both h).2).1).trans
          (sat (d,e) (.head _)).symm)
      · cases m with
        | head => contradiction
        | tail _ mem => exact (if_neg eq).trans (init i mem)
    · intro i m
      exact sat i (.tail _ m)

def inputs (m : Module) := (m.2.1.filter (fun p => !p.2)).map Prod.fst
def outputs (m : Module) := (m.2.1.filter Prod.snd).map Prod.fst
def equations (m : Module) := m.2.2.2

def distinct : Names → Bool
  | [] => true
  | a::as => !has a as && distinct as

-- Sorted equations are an untrusted scheduling hint. The checker requires
-- exactly the declared destinations and all original equations in both directions.
def certified (m : Module) (p : Program) :=
  distinct (inputs m ++ outputs m ++ m.2.2.1) &&
  (distinct ((equations m).map Prod.fst) &&
  (equalSet (outputs m ++ m.2.2.1) (p.map Prod.fst) &&
  (equalSet (equations m) p &&
  (good (inputs m) p && subset (outputs m) (after (inputs m) p)))))

def Solution (m : Module) (s v : Values) :=
  Agree (inputs m) s v ∧ Satisfies (equations m) v

theorem total (m : Module) (p : Program) (h : certified m p = true) (s : Values) :
    Solution m s (run p s) := by
  have c := (both (both (both h).2).2).2
  have g := (both (both c).2).1
  exact ⟨fun i hi => (preserves _ _ g s i hi).symm,
    transport _ _ (both (both c).1).1 _ (realizes _ _ g s)⟩

theorem uniqueOutputs (m : Module) (p : Program) (h : certified m p = true)
    (s v : Values) (sol : Solution m s v) : Agree (outputs m) (run p s) v := by
  have c := (both (both (both h).2).2).2
  have g := (both (both c).2).1
  have det := determined _ _ g s v sol.1 (transport _ _ (both (both c).1).2 _ sol.2)
  intro i hi
  exact det i (found _ _ (each (both (both c).2).2 i hi))
end HDL
