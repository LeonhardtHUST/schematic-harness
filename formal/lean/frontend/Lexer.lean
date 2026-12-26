-- Concrete ASCII tokens over the original byte stream. UTF-8 is allowed in
-- comments. No decoding of identifiers, escapes or synthesis directives.
namespace HDL
abbrev Bytes := List Nat
abbrev Tokens := List Bytes
def ascii (s : String) := s.data.map Char.toNat

def blank (c : Nat) : Bool := c == 32 || c == 9 || c == 10 || c == 12 || c == 13
def alpha (c : Nat) : Bool :=
  c == 95 || (65 ≤ c && c ≤ 90) || (97 ≤ c && c ≤ 122)
def digit (c : Nat) : Bool := 48 ≤ c && c ≤ 57
def word (c : Nat) := alpha c || digit c || c == 36
def number (c : Nat) := alpha c || digit c || c == 39 || c == 63
def identifier : Bytes → Bool
  | [] => false
  | c :: rest => alpha c && rest.all word
def two (x y : Nat) : Bool :=
  (y == 61 && (x == 60 || x == 62 || x == 61 || x == 33)) ||
  (x == 126 && (y == 38 || y == 124 || y == 94)) ||
  (x == 94 && y == 126) || (x == 38 && y == 38) || (x == 124 && y == 124) ||
  (x == 39 && (y == 48 || y == 49))

def afterBlock : Bytes → Option Bytes
  | [] => none
  | 42 :: 47 :: rest => some rest
  | _ :: rest => afterBlock rest

-- One maximal lexical unit, distinguishing trivia from end of input.
def next : Bytes → Option (Option Bytes × Bytes)
  | [] => none
  | 47 :: 47 :: rest => some (none, rest.dropWhile fun c => !(c == 10 || c == 13))
  | 47 :: 42 :: rest => (afterBlock rest).map fun tail => (none,tail)
  | x :: xs =>
    if blank x then some (none,xs.dropWhile blank)
    else if alpha x then some (some (x :: xs.takeWhile word), xs.dropWhile word)
    else if digit x then some (some (x :: xs.takeWhile number), xs.dropWhile number)
    else match xs with
      | y :: ys =>
        if two x y then some (some [x,y],ys)
        else if (ascii "~&|^=(),;?:[]#.+-<>@!").contains x then some (some [x],xs) else none
      | [] => if (ascii "~&|^=(),;?:[]#.+-<>@!").contains x then some (some [x],[]) else none

-- The inductive judgement fixes the entire stream, including the suffix
-- after the final token. There is no rule for an unrecognised byte.
inductive Scans : Bytes → Tokens → Prop where
  | endOfFile : Scans [] []
  | skip {s r ts} : next s = some (none,r) → Scans r ts → Scans s ts
  | emit {s r t ts} : next s = some (some t,r) → Scans r ts → Scans s (t :: ts)

def lex : Nat → Bytes → Option Tokens
  | 0, _ => none
  | _+1, [] => some []
  | n+1, x :: xs =>
    match next (x :: xs) with
    | none => none
    | some (none,r) => lex n r
    | some (some t,r) => (lex n r).map (t :: ·)

theorem accepted (n : Nat) (s : Bytes) (ts : Tokens) (h : lex n s = some ts) : Scans s ts := by
  induction n generalizing s ts with
  | zero => contradiction
  | succ n ih =>
    cases s with
    | nil =>
      change some [] = some ts at h
      cases h
      exact .endOfFile
    | cons x xs =>
      rw [lex] at h
      split at h
      · contradiction
      · exact .skip (by assumption) (ih _ _ h)
      · rename_i t r eq
        cases e : lex n r with
        | none => rw [e] at h; contradiction
        | some tail =>
          rw [e] at h
          cases h
          exact .emit eq (ih r tail e)

theorem complete {s : Bytes} {ts : Tokens} (h : Scans s ts) :
    ∃ k, ∀ n, lex (n+k) s = some ts := by
  induction h with
  | endOfFile => exact ⟨1,fun _ => rfl⟩
  | @skip s r ts eq _ ih =>
    obtain ⟨k,hk⟩ := ih
    refine ⟨k+1,?_⟩
    intro n
    cases s with
    | nil => contradiction
    | cons x xs =>
      change lex ((n+k)+1) (x::xs) = _
      rw [lex,eq]
      exact hk n
  | @emit s r t ts eq _ ih =>
    obtain ⟨k,hk⟩ := ih
    refine ⟨k+1,?_⟩
    intro n
    cases s with
    | nil => contradiction
    | cons x xs =>
      change lex ((n+k)+1) (x::xs) = _
      rw [lex,eq]
      dsimp
      rw [hk n]
      rfl

theorem unique {s : Bytes} {a b : Tokens} (ha : Scans s a) (hb : Scans s b) : a = b := by
  obtain ⟨ka,h⟩ := complete ha
  obtain ⟨kb,g⟩ := complete hb
  have e := h kb
  rw [Nat.add_comm,g] at e
  exact (Option.some.inj e).symm
end HDL
