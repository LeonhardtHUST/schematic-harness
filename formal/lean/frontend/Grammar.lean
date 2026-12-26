import Lexer

namespace HDL

abbrev Stream := List String

-- Combinators give an executable recognizer and, independently, a
-- relational grammar. Sequential composition quantifies over the split
-- point, lookahead never consumes text, and failure has no derivation.
structure Grammar (α : Type) where
  run : Stream → Option (α × Stream)
  derives : Stream → α → Stream → Prop
  correct : ∀ s x r, run s = some (x,r) ↔ derives s x r

def done (x : α) : Grammar α where
  run s := some (x,s)
  derives s y r := x = y ∧ s = r
  correct := by
    intro s y r
    constructor
    · intro h
      exact Prod.mk.inj (Option.some.inj h)
    · rintro ⟨rfl,rfl⟩; rfl

def reject : Grammar α where
  run _ := none
  derives _ _ _ := False
  correct := by
    intro s x r
    constructor <;> intro h <;> contradiction

def followed (p : Grammar α) (q : α → Grammar β) : Grammar β where
  run s := (p.run s).bind fun (a,r) => (q a).run r
  derives s b r := ∃ a mid, p.derives s a mid ∧ (q a).derives mid b r
  correct := by
    intro s x r
    dsimp only
    constructor
    · cases e : p.run s with
      | none => intro h; contradiction
      | some ar =>
        obtain ⟨a,m⟩ := ar
        intro h
        exact ⟨a,m,(p.correct s a m).mp e,((q a).correct m x r).mp h⟩
    · rintro ⟨a,m,h,g⟩
      rw [(p.correct s a m).mpr h]
      exact ((q a).correct m x r).mpr g

instance : Monad Grammar where
  pure := done
  bind := followed

def look : Grammar String where
  run s := some (s.headD "",s)
  derives s x r := s.headD "" = x ∧ s = r
  correct := by
    intro s y r
    constructor
    · intro h
      exact Prod.mk.inj (Option.some.inj h)
    · rintro ⟨rfl,rfl⟩; rfl

def satisfy (ok : String → Bool) : Grammar String where
  run
    | x :: xs => if ok x then some (x,xs) else none
    | [] => none
  derives s x r := s = x :: r ∧ ok x = true
  correct := by
    intro s x r
    dsimp only
    constructor
    · cases s with
      | nil => intro h; contradiction
      | cons y ys =>
        dsimp only
        cases e : ok y with
        | false => intro h; contradiction
        | true =>
          intro h
          change some (y,ys) = some (x,r) at h
          obtain ⟨rfl,rfl⟩ := Prod.mk.inj (Option.some.inj h)
          exact ⟨rfl,e⟩
    · rintro ⟨rfl,h⟩
      exact if_pos h

def want (s : String) : Grammar Unit := do
  let _ ← satisfy (· == s)
  pure ()

def optionalToken (s : String) : Grammar Bool := do
  if (← look) == s then want s; pure true else pure false

def Accepts (g : Grammar α) (source : Bytes) (ts : Stream) (a : α) :=
  Scans source (ts.map ascii) ∧ g.derives ts a []

theorem sound (g : Grammar α) (source : Bytes) (ts : Stream) (a : α) (fuel : Nat)
    (l : lex fuel source = some (ts.map ascii)) (p : g.run ts = some (a,[])) :
    Accepts g source ts a :=
  ⟨accepted _ _ _ l,(g.correct _ _ _).mp p⟩

theorem recognizes (g : Grammar α) (source : Bytes) (ts : Stream) (a : α)
    (h : Accepts g source ts a) :
    (∃ k, ∀ n, lex (n+k) source = some (ts.map ascii)) ∧ g.run ts = some (a,[]) :=
  ⟨complete h.1,(g.correct _ _ _).mpr h.2⟩

theorem deterministic (g : Grammar α) (s : Stream) (a b : α) (x y : Stream)
    (ha : g.derives s a x) (hb : g.derives s b y) : a = b ∧ x = y := by
  have e := ((g.correct _ _ _).mpr ha).symm.trans ((g.correct _ _ _).mpr hb)
  exact Prod.mk.inj (Option.some.inj e)

end HDL
