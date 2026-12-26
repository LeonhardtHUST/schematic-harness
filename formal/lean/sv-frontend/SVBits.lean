import Equations

open HDL
namespace SV

abbrev Param := String × Nat
abbrev Params := List Param
abbrev Bounds := Option (Nat × Nat)
-- Direction: none is local, some false is input, some true is output.
abbrev Decl := String × Option Bool × Bounds
abbrev Bit := Option Nat × String
abbrev Group := Decl × List Bit
abbrev Scope := Params × List Decl
abbrev Override := Bool × Params

def ensure (b : Bool) : Grammar Unit := if b then pure () else reject
def need : Option α → Grammar α
  | some a => pure a
  | none => reject

def svName : Grammar String := do
  let n ← ident
  ensure (n.length ≤ 128 && !(ascii n).contains 36)
  pure n

def findName (xs : List (String × α)) (n : String) : Option α :=
  (xs.find? (fun p => p.1 == n)).map Prod.snd

def decimalBytes (s : Bytes) : Option Nat :=
  if s.isEmpty || s.length > 5 || (s.length > 1 && s.head? == some 48) ||
     !s.all digit then none
  else
    let n := s.foldl (fun n i => n * 10 + (i - 48)) 0
    if n > 65535 then none else some n

def decimal (s : String) := decimalBytes (ascii s)

def value (ps : Params) : Grammar Nat := do
  let x ← satisfy (fun _ => true)
  match decimal x with
  | some n => pure n
  | none => need (findName ps x)

def tailSum (ps : Params) : Nat → Nat → Grammar Nat
  | 0, _ => reject
  | k+1, x => do
    let t ← look
    if t == "+" || t == "-" then
      want t
      let y ← value ps
      ensure (if t == "-" then decide (y ≤ x) else decide (x+y ≤ 65535))
      tailSum ps k (if t == "-" then x-y else x+y)
    else pure x

def size (ps : Params) : Grammar Nat := do
  tailSum ps 16 (← value ps)

def params (overrides : Params) : Nat → Params → Grammar Params
  | 0, _ => reject
  | k+1, ps => do
    if ps.isEmpty || (← look) == "parameter" then
      want "parameter"
      let _ ← optionalToken "integer"
    let id ← svName
    ensure (findName ps id).isNone
    want "="
    let fallback ← size ps
    let n := (findName overrides id).getD fallback
    ensure (decide (n ≤ 65535))
    let next := ps ++ [(id,n)]
    if ← optionalToken "," then params overrides k next
    else want ")"; pure next

def header (cfg : Override) : Grammar Params := do
  let ps ← if ← optionalToken "#" then do
      ensure cfg.1
      want "("
      params cfg.2 128 []
    else pure []
  ensure (distinct (cfg.2.map Prod.fst) && subset (cfg.2.map Prod.fst) (ps.map Prod.fst))
  pure ps

def width (l r : Nat) := (l-r) + (r-l) + 1

def packed (vector : Bool) (ps : Params) : Grammar Bounds := do
  if ← optionalToken "[" then
    ensure vector
    let l ← size ps
    want ":"
    let r ← size ps
    want "]"
    ensure (decide (width l r ≤ 256))
    pure (some (l,r))
  else pure none

-- In either direction the first item is the declared left (MSB) end.
def bits (name : String) : Bounds → List Bit
  | none => [(none,name)]
  | some (l,r) => (List.range (width l r)).map fun i =>
    let n := if l ≤ r then l+i else l-i
    (some n,name ++ "_" ++ toString n)

def group (d : Decl) : Group := (d,bits d.1 d.2.2)
def flat (d : Decl) := (group d).2.map Prod.snd

def portList (vector : Bool) (ps : Params) :
    Nat → Option (Bool × Bounds) → Grammar (List Decl)
  | 0, _ => reject
  | k+1, previous => do
    let t ← look
    let (out,range) ← if t == "input" || t == "output" then do
        want t
        want "logic"
        pure (t == "output", ← packed vector ps)
      else need previous
    let n ← svName
    let d := (n,some out,range)
    if ← optionalToken "," then
      pure (d :: (← portList vector ps k (some (out,range))))
    else pure [d]

def locals (vector : Bool) (ps : Params) :
    Nat → Option Bounds → Grammar (List Decl)
  | 0, _ => reject
  | k+1, previous => do
    if previous.isNone && (← look) != "logic" then pure [] else
      let range ← match previous with
        | none => do want "logic"; packed vector ps
        | some r => pure r
      let n ← svName
      let next ← if ← optionalToken "," then pure (some range)
        else do want ";"; pure none
      pure ((n,none,range) :: (← locals vector ps k next))

def reference (scope : Scope) (select : Bool) : Grammar Names := do
  let n ← svName
  let (_,range) ← need (findName scope.2 n)
  if ← optionalToken "[" then
    ensure select
    let (l,r) ← need range
    let a ← size scope.1
    let b ← if ← optionalToken ":" then size scope.1 else pure a
    want "]"
    ensure (if l ≤ r then l ≤ a && a ≤ b && b ≤ r else l ≥ a && a ≥ b && b ≥ r)
    pure ((bits n (some (a,b))).map Prod.snd)
  else pure ((bits n range).map Prod.snd)

def literal (s : String) (n : Nat) : Option (List Term) := do
  if s == "'0" || s == "'1" then some (List.replicate n (.bit (s == "'1"))) else
    let bytes := ascii s
    let len ← decimalBytes (bytes.takeWhile digit)
    let 39 :: op :: ds := bytes.dropWhile digit | none
    if (op == 98 || op == 66) && ds.length == n && len == n &&
        ds.all (fun c => c == 49 || c == 48) then
      some (ds.map fun c => .bit (c == 49))
    else none

abbrev Lanes := List Term

def vectorAtom (scope : Scope) (w : Nat) (sub : Nat → Grammar Lanes) : Grammar Lanes := do
  let t ← look
  if t == "(" then
    want "("
    let a ← sub 0
    want ")"
    pure a
  else if t == "~" then
    want "~"
    ensure ((← look) != "~")
    pure ((← sub 4).map Term.inv)
  else if identifier (ascii t) then
    pure ((← reference scope true).map Term.ref)
  else
    want t
    need (literal t w)

def vectorChain (sub : Nat → Grammar Lanes) (w min : Nat) : Nat → Lanes → Grammar Lanes
  | 0, _ => reject
  | k+1, a => do
    let t ← look
    let (prec,code) := binOp t
    if prec > 0 && min ≤ prec then
      want t
      let b ← sub (prec+1)
      ensure (a.length == w && b.length == w)
      vectorChain sub w min k (List.zipWith (Term.bin code) a b)
    else if min == 0 && t == "?" then
      let [.ref test] := a | reject
      want "?"
      let yes ← sub 0
      want ":"
      let no ← sub 0
      ensure (yes.length == w && no.length == w)
      pure (List.zipWith (Term.mux (.ref test)) yes no)
    else
      ensure (a.length == w)
      pure a

def vectorExpr (scope : Scope) (w : Nat) : Nat → Nat → Grammar Lanes
  | 0, _ => reject
  | k+1, min => do
    let a ← vectorAtom scope w (vectorExpr scope w k)
    vectorChain (vectorExpr scope w k) w min (k+1) a

end SV
