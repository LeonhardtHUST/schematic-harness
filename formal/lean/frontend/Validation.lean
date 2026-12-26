import Equivalence
namespace HDL
set_option synthInstance.maxSize 10000

-- Each certificate includes raw file bytes, JS lexer output, an independent
-- syntax tree, a scheduling witness, and the actual Logic IR equations.
abbrev Artifact := Bytes × Stream × Module × Program × Module × Program
abbrev Diagram := Module × Program
abbrev Bundle := String × Diagram × Artifact × Option Artifact

def source (a : Artifact) := a.2.2.1
def schedule (a : Artifact) := a.2.2.2.1
def decoded (a : Artifact) := a.2.2.2.2.1
def order (a : Artifact) := a.2.2.2.2.2

def fuel : Nat := 2097152

def ValidTokens (a : Artifact) :=
  (scalar fuel).derives a.2.1 (source a) [] ∧
  (source a).1 = (decoded a).1 ∧ (source a).2.1 = (decoded a).2.1 ∧
  Equivalent (source a) (decoded a)

def checkedTokens (a : Artifact) : Bool :=
  decide ((scalar fuel).run a.2.1 = some (source a,[])) &&
  (decide ((source a).1 = (decoded a).1) &&
  (decide ((source a).2.1 = (decoded a).2.1) &&
  same (source a) (decoded a) (schedule a) (order a)))

theorem validateTokens (a : Artifact) (h : checkedTokens a = true) : ValidTokens a := by
  have pc := both h
  have id := both pc.2
  have ports := both id.2
  exact ⟨(parseScalar _ _ _).mp (of_decide_eq_true pc.1),
    of_decide_eq_true id.1,of_decide_eq_true ports.1,sameCorrect _ _ _ _ ports.2⟩

-- Preserve the entire byte stream in the binding. An optional UTF-8 BOM
-- is recognized only at the beginning of the file.
def contents : Bytes → Bytes
  | 239 :: 187 :: 191 :: more => more
  | raw => raw

def Valid (a : Artifact) := Scans (contents a.1) (a.2.1.map ascii) ∧ ValidTokens a
def check (a : Artifact) : Bool :=
  decide (lex fuel (contents a.1) = some (a.2.1.map ascii)) && checkedTokens a

theorem validate (a : Artifact) (h : check a = true) : Valid a :=
  ⟨accepted _ _ _ (of_decide_eq_true (both h).1),validateTokens _ (both h).2⟩

def WithReference (a : Artifact) : Option Artifact → Prop
  | none => True
  | some r => Valid r ∧ Equivalent (source r) (source a)

def checkReference (a : Artifact) : Option Artifact → Bool
  | none => true
  | some r => check r && same (source r) (source a) (schedule r) (schedule a)

def Verified (b : Bundle) :=
  let a := b.2.2.1
  Valid a ∧ Equivalent b.2.1.1 (source a) ∧ WithReference a b.2.2.2

def verify (b : Bundle) : Bool :=
  let a := b.2.2.1
  check a && (same b.2.1.1 (source a) b.2.1.2 (schedule a) &&
    checkReference a b.2.2.2)

theorem verified (b : Bundle) (h : verify b = true) : Verified b := by
  have left := both h
  have right := both left.2
  refine ⟨validate _ left.1,sameCorrect _ _ _ _ right.1,?_⟩
  have ref := right.2
  cases e : b.2.2.2 with
  | none => exact True.intro
  | some r =>
    rw [e] at ref
    exact ⟨validate _ (both ref).1,sameCorrect _ _ _ _ (both ref).2⟩
end HDL
