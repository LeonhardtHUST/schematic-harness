import Temporal
import HierarchySyntax

namespace Witness
open HDL Temporal

-- The embedded source and token lists can contain quoted commas,
-- quotes, comments and newlines. Decode the escapes used by JSON.stringify.
def escape : Char → Option Char
  | '"' => some '"'
  | '\\' => some '\\'
  | 't' => some '\t'
  | 'r' => some '\r'
  | 'n' => some '\n'
  | 'f' => some (Char.ofNat 12)
  | 'b' => some (Char.ofNat 8)
  | _ => none

def quoted : List Char → List Char → Option (String × List Char)
  | [], _ => none
  | '"'::tail, acc => some (String.mk ('"' :: acc.reverse),tail)
  | '\\'::c::tail, acc => do quoted tail ((← escape c) :: acc)
  | c::tail, acc =>
    if c.toNat < 32 then none else quoted tail (c :: acc)

def scan : Nat → List Char → Stream → Option Stream
  | 0, _, _ => none
  | n+1, cs, acc => do
    let c::tail := cs.dropWhile whitespace | return acc.reverse
    if c == '"' then
      let (t,rest) ← quoted tail []
      scan n rest (t :: acc)
    else if digit c.toNat then
      let more := fun x : Char => digit x.toNat
      scan n (tail.dropWhile more) (String.mk (c :: tail.takeWhile more) :: acc)
    else if ['{','}', '[',']',',',':'].contains c then
      scan n tail (String.singleton c :: acc)
    else none

-- Compare against the source bytes that the HDL lexer consumes. JSON
-- uses UTF-8, including in Verilog comments outside the ASCII grammar.
def bytes (c : Char) : Bytes :=
  let n := c.toNat
  let rest := fun k => 128 + k % 64
  if n < 128 then [n]
  else if n < 2048 then [192 + n / 64,rest n]
  else if n < 65536 then [224 + n / 4096,rest (n / 64),rest n]
  else [240 + n / 262144,rest (n / 4096),rest (n / 64),rest n]

-- CheckDesign folds a sorted object into a list by prepending each entry.
def insert (p : String × Nat) : Hierarchy.Env → Hierarchy.Env
  | [] => [p]
  | x :: xs => if x.1 < p.1 then p :: x :: xs else x :: insert p xs

abbrev Layout := Bytes × Option (String × Hierarchy.Env) × Stream × Stream × Stream

def record : Grammar Layout := do
  want "{"
  key "version"
  want "\"hdl-elaboration/1"
  nextKey "source"
  let src ← stringVal
  nextKey "top"
  let top ← stringVal
  nextKey "parameters"
  let ps ← parameters
  nextKey "tokens"
  let ts ← array stringVal
  nextKey "flat"
  let flat ← array stringVal
  nextKey "scalar"
  let scalar ← array stringVal
  want "}"
  pure (src.data.bind bytes,some (top,ps.foldr insert []),ts,flat,scalar)

def lex (s : String) := scan fuel s.data []

def decode (s : String) := lex s >>= finish record
def graph (s : String) := lexJSON (partition s.data) >>= finish Temporal.graph

def Describes (s : String) (v : Layout) : Prop :=
  ∃ ts, lex s = some ts ∧ record.derives ts v []

def Represents (s : String) (m : HDL.Module) : Prop :=
  ∃ ts, lexJSON (partition s.data) = some ts ∧ Temporal.graph.derives ts m []

theorem full (p : Grammar α) (ts : Option Stream) (x : α) :
    (ts >>= finish p) = some x ↔ ∃ t, ts = some t ∧ p.derives t x [] := by
  cases ts with
  | none =>
    constructor
    · intro h; contradiction
    · rintro ⟨_,h,_⟩; contradiction
  | some t =>
    constructor
    · intro h; exact ⟨t,rfl,(Temporal.done _ _ _).mp h⟩
    · rintro ⟨_,e,h⟩
      cases e
      exact (Temporal.done _ _ _).mpr h

theorem exactDecode (s : String) (v : Layout) : decode s = some v ↔ Describes s v :=
  full record (lex s) v

theorem exactGraph (s : String) (m : HDL.Module) : graph s = some m ↔ Represents s m :=
  full Temporal.graph (lexJSON (partition s.data)) m

theorem unique {s : String} {v w : Layout} (a : Describes s v) (b : Describes s w) : v = w :=
  Option.some.inj (((exactDecode s v).mpr a).symm.trans ((exactDecode s w).mpr b))

end Witness
