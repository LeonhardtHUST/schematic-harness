import Temporal

namespace Artifact
open HDL SV Temporal

-- Generated names are printable ASCII. Decode escaped ASCII before comparing
-- keys, so "path" and "\u0070ath" cannot disguise a duplicate.
def hex (c : Char) : Option Nat :=
  let n := c.toNat
  if digit n then some (n-48)
  else if 65 ≤ n && n ≤ 70 then some (n-55)
  else if 97 ≤ n && n ≤ 102 then some (n-87)
  else none

def quoted : List Char → List Char → Option (String × List Char)
  | [], _ => none
  | '"'::tail, acc => some (String.mk ('"' :: acc.reverse),tail)
  | '\\'::'u'::'0'::'0'::a::b::tail, acc => do
    let v := (← hex a) * 16 + (← hex b)
    guard (32 ≤ v && v ≤ 126)
    quoted tail (Char.ofNat v :: acc)
  | '\\'::c::tail, acc => do
    guard (['"','\\','/'].contains c)
    quoted tail (c::acc)
  | c::tail, acc => do
    guard (plain c)
    quoted tail (c::acc)

def scan : Nat → List Char → Stream → Option Stream
  | 0, _, _ => none
  | n+1, cs, acc => do
    let c::tail := cs.dropWhile whitespace | return acc.reverse
    if c == '"' then
      let (t,rest) ← quoted tail []
      scan n rest (t :: acc)
    else if digit c.toNat then
      let more := fun x : Char => digit x.toNat
      guard (c != '0' || (tail.takeWhile more).isEmpty)
      scan n (tail.dropWhile more) (String.mk (c :: tail.takeWhile more) :: acc)
    else if c == 't' then
      let 'r'::'u'::'e'::rest := tail | none
      scan n rest ("true"::acc)
    else if ['{','}', '[',']',',',':'].contains c then
      scan n tail (String.singleton c :: acc)
    else none

def tokens (raw : Raw) : Option Stream := do
  return (← raw.mapM (fun s => scan fuel s.data [])).join

-- Keep every object member until duplicate detection. Field order is
-- immaterial, but arrays preserve instance, state, port and component order.
inductive Value
  | str (s : String)
  | num (n : Nat)
  | yes
  | obj (xs : List (String × Value))
  | arr (xs : List Value)

abbrev Fields := List (String × Value)

def member (g : Grammar Value) : Grammar (String × Value) := do
  let k ← stringVal
  want ":"
  pure (k,← g)

def value : Nat → Grammar Value
  | 0 => reject
  | n+1 => do
    if ← optionalToken "{" then
      if ← optionalToken "}" then pure (.obj [])
      else
        let xs ← items (member (value n)) fuel
        ensure (distinct (xs.map Prod.fst))
        want "}"
        pure (.obj xs)
    else if (← look) == "[" then pure (.arr (← array (value n)))
    else if ← optionalToken "true" then pure .yes
    else if (← look).data.head? == some '"' then pure (.str (← stringVal))
    else pure (.num (← natural))

def grammar := value 10

def decode (read : Value → Option α) (raw : Raw) := tokens raw >>= finish grammar >>= read

def Describes (read : Value → Option α) (raw : Raw) (x : α) : Prop :=
  ∃ ts v, tokens raw = some ts ∧ grammar.derives ts v [] ∧ read v = some x

theorem exactDecode (read : Value → Option α) (raw : Raw) (x : α) :
    decode read raw = some x ↔ Describes read raw x := by
  unfold decode
  constructor
  · intro h
    cases e : tokens raw with
    | none => rw [e] at h; contradiction
    | some ts =>
      rw [e] at h
      change (finish grammar ts >>= read) = some x at h
      cases v : finish grammar ts with
      | none => rw [v] at h; contradiction
      | some y =>
        rw [v] at h
        exact ⟨ts,y,e,(Temporal.done _ _ _).mp v,h⟩
  · rintro ⟨ts,v,e,d,f⟩
    rw [e]
    change (finish grammar ts >>= read) = some x
    rw [(Temporal.done _ _ _).mpr d]
    exact f

theorem unique {α : Type} {read : Value → Option α} {raw : Raw} {x y : α}
    (a : Describes read raw x) (b : Describes read raw y) : x = y :=
  Option.some.inj (((Artifact.exactDecode read raw x).mpr a).symm.trans ((Artifact.exactDecode read raw y).mpr b))

def fields : Value → Option Fields
  | .obj xs => some xs
  | _ => none

def list : Value → Option (List Value)
  | .arr xs => some xs
  | _ => none

def text : Value → Option String
  | .str s => some s
  | _ => none

def names (v : Value) : Option Names := do (← list v).mapM text

def obj (v : Value) (keys : Names) : Option Fields := do
  let xs ← fields v
  guard (equalSet (xs.map Prod.fst) keys)
  return xs

def get (xs : Fields) (k : String) := xs.lookup k >>= text

-- Match the descending key order used by ReadDiagram.entries, regardless of
-- the input ordering. The table uses the same normalization for named ports.
def insert (x : String × α) : List (String × α) → List (String × α)
  | [] => [x]
  | y::ys => if y.1 < x.1 then x::y::ys else y::insert x ys

def sorted (xs : List (String × α)) := xs.foldr insert []

def bindings (v : Value) : Option (List (String × String)) := do
  let xs ← fields v
  return sorted (← xs.mapM fun (k,t) => do pure (k,← text t))
end Artifact
