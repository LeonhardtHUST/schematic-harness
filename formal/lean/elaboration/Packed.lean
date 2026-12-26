import Soundness

namespace Hierarchy.Packed
abbrev Signals := Named Text

def bit (id : String) (i : Nat) := id ++ "_" ++ toString i

def rangeBits (id : String) (left right : Nat) : Text :=
  (indices left (left ≤ right) (if left ≤ right then right-left+1 else left-right+1)).map (bit id)

theorem rangeAt (id : String) (left right i : Nat)
    (bound : i < (if left ≤ right then right-left+1 else left-right+1)) :
    (rangeBits id left right).get? i =
      some (bit id (if left ≤ right then left+i else left-i)) := by
  rw [rangeBits,List.get?_map,index _ _ _ _ bound]
  by_cases e : left ≤ right
  · rw [if_pos e,decide_eq_true e]; rfl
  · rw [if_neg e,decide_eq_false e]; rfl

def packed (id : String) : Text → Option Text
  | [] => some [id]
  | ["[",x,"]"] => do return [bit id (← atom [] x)]
  | ["[",x,":",y,"]"] => do
    let l ← atom [] x
    let r ← atom [] y
    guard ((if l ≤ r then r-l else l-r) < 256)
    return rangeBits id l r
  | _ => none

def reference (s : Signals) : Text → Option (Text × Text)
  | [] => none
  | id :: rest => do
    let all ← s.lookup id
    let (sel,tail) ← dimension rest
    if sel.isEmpty then return (all,tail)
    let xs ← packed id sel
    -- The requested bits must be a contiguous subsequence, in order.
    let first ← xs.head?
    guard (((all.dropWhile (· != first)).take xs.length) == xs)
    return (xs,tail)

def declarations (old : Text) : List Text → Option (Signals × Text)
  | [] => some ([],[])
  | ds :: tail => do
    let (dir,ids) := match ds with
      | "input" :: rest => (["input"],rest)
      | "output" :: rest => (["output"],rest)
      | "wire" :: rest => (["wire"],rest)
      | _ => ([],ds)
    let (shape,[id]) ← if dir.isEmpty then some (old,ids)
      else dimension (if ids.head? == some "wire" then ids.drop 1 else ids) | none
    let bits ← packed id shape
    let (ns,output) ← declarations shape tail
    let sep := if tail.isEmpty then [] else [","]
    return ((id,bits) :: ns,dir ++ bits.intersperse "," ++ sep ++ output)

def literal (t : String) : Option Text := do
  let (n,rest) := t.data.span (fun c => HDL.digit c.toNat)
  let '\'' :: base :: digits := rest | none
  guard ((base == 'b' || base == 'B') && digits.all (fun c => c == '0' || c == '1'))
  guard (n == (toString digits.length).data)
  return digits.map fun c => if c == '1' then "1'b1" else "1'b0"

def operand (s : Signals) (width : Nat) (x : String) (xs : Text) : Option (Text × Text) := do
  if ["~","&","^","|","(",")"].contains x then return (List.replicate width x,xs)
  if let some bits := literal x then return (bits,xs)
  reference s (x :: xs)

-- One column for every syntactic position in the RHS. Column i is
-- a list of tokens in MSB-first order, irrespective of the written bounds.
def columns (s : Signals) (width : Nat) : Nat → Text → Option (List Text)
  | _, [] => some []
  | n+1, x :: xs => do
    let (col,tail) ← operand s width x xs
    guard (col.length == width)
    return col :: (← columns s width n tail)
  | _, _ => none

-- A declarative lane is a projection of the operand matrix at one
-- ordinal. The executable implementation instead consumes column heads.
def project (i : Nat) (cols : List Text) := cols.map fun col => (col.get? i).getD ""

def row (target : String) (rhs : Text) := ["assign",target,"="] ++ rhs ++ [";"]

def lanes : Text → List Text → List Text
  | [], _ => []
  | x :: xs, cols =>
    row x (cols.map (fun col => col.headD "")) :: lanes xs (cols.map (·.drop 1))

private theorem headProject (cols : List Text) :
    cols.map (fun col => col.headD "") = project 0 cols := by
  induction cols with
  | nil => rfl
  | cons col cols ih =>
    unfold project at *
    rw [List.map,List.map,ih]
    cases col <;> rfl

private theorem nextProject (i : Nat) (cols : List Text) :
    project i (cols.map (·.drop 1)) = project (i+1) cols := by
  induction cols with
  | nil => rfl
  | cons col cols ih =>
    unfold project at *
    rw [List.map,List.map,List.map,ih]
    cases col <;> rfl

theorem laneAt (targets : Text) (cols : List Text) (i : Nat) :
    (lanes targets cols).get? i = (targets.get? i).map (fun t => row t (project i cols)) := by
  induction targets generalizing cols i with
  | nil => cases i <;> rfl
  | cons x xs ih =>
    cases i with
    | zero => rw [lanes,headProject]; rfl
    | succ i =>
      rw [lanes,List.get?_cons_succ,List.get?_cons_succ,ih,nextProject]

def assignment (s : Signals) (tokens : Text) : Option (Text × List Text) := do
  let (targets,"=" :: rhs) ← reference s tokens | none
  return (targets,← columns s targets.length rhs.length rhs)

def primitive (s : Signals) (op : String) (tokens : Text) : Option Text := do
  guard (["and","or","xor","nand","nor","not"].contains op)
  let (name,"(" :: args) := if tokens.head? == some "(" then ([],tokens)
    else (tokens.take 1,tokens.drop 1) | none
  guard (args.getLast? == some ")")
  let pins ← (commas args.dropLast).mapM fun pin => do
    let ([b],[]) ← reference s pin | none
    pure b
  return op :: name ++ ["("] ++ pins.intersperse "," ++ [")",";"]

def command (s : Signals) (op : String) (tokens : Text) : Option (Signals × Text) := do
  if op == "wire" then
    let (more,decls) ← declarations [] (commas (op :: tokens))
    return (more ++ s,decls ++ [";"])
  else if op == "assign" then
    let (targets,cols) ← assignment s tokens
    return (s,(lanes targets cols).join)
  else return (s,← primitive s op tokens)

def body (s : Signals) : Nat → Text → Option Text
  | _, [] => none
  | n, op :: xs =>
    if op = "endmodule" then if xs.isEmpty then some ["endmodule"] else none
    else match n with
      | 0 => none
      | k+1 => do
        let (tokens,tail) ← before ";" xs
        let (next,out) ← command s op tokens
        return out ++ (← body next k tail)

def scalarize : Text → Option Text
  | op :: name :: left :: xs =>
    if op = "module" then if left = "(" then do
      let (pins,rest) ← before ")" xs
      let sep :: tail := rest | none
      if sep = ";" then
        let (s,decls) ← declarations [] (commas pins)
        return ["module",name,"("] ++ decls ++ [")",";"] ++ (← body s tail.length tail)
      else none
    else none else none
  | _ => none

-- In the declarative semantics every target has exactly one scalar
-- assignment in the original target order. This includes the out-of-range
-- case where both sides of the projection are none.
inductive Emits (s : Signals) : String → Text → Signals → Text → Prop where
  | wire {tokens more decls} :
      declarations [] (commas ("wire" :: tokens)) = some (more,decls) →
      Emits s "wire" tokens (more ++ s) (decls ++ [";"])
  | assign {tokens targets cols} {rows : List Text} :
      assignment s tokens = some (targets,cols) →
      (∀ i, rows.get? i = (targets.get? i).map (fun t => row t (project i cols))) →
      Emits s "assign" tokens s rows.join
  | gate {op tokens out} : primitive s op tokens = some out → Emits s op tokens s out

inductive LowerBody : Signals → Text → Text → Prop where
  | done {s} : LowerBody s ["endmodule"] ["endmodule"]
  | more {s op xs tokens rest next out tail} :
      before ";" xs = some (tokens,rest) →
      Emits s op tokens next out → LowerBody next rest tail →
      LowerBody s (op::xs) (out ++ tail)

inductive Lowers : Text → Text → Prop where
  | moduleBody {name xs pins rest s decls out} :
      before ")" xs = some (pins,";" :: rest) →
      declarations [] (commas pins) = some (s,decls) →
      LowerBody s rest out →
      Lowers ("module" :: name :: "(" :: xs)
        (["module",name,"("] ++ decls ++ [")",";"] ++ out)

private theorem commandSound (s : Signals) (op : String) (tokens : Text) (next : Signals) (out : Text)
    (h : command s op tokens = some (next,out)) : Emits s op tokens next out := by
  unfold command at h
  cases w : (op == "wire") with
  | true =>
    have e := of_decide_eq_true (by exact w : decide (op = "wire") = true)
    subst op
    rw [if_pos w] at h
    obtain ⟨⟨more,decls⟩,d,t⟩ := bindStep h
    cases t
    exact .wire d
  | false =>
    rw [w,if_neg (by decide : ¬false = true)] at h
    cases b : (op == "assign") with
    | true =>
      have e := of_decide_eq_true (by exact b : decide (op = "assign") = true)
      subst op
      rw [if_pos b] at h
      obtain ⟨⟨targets,cols⟩,a,t⟩ := bindStep h
      cases t
      exact .assign a (laneAt targets cols)
    | false =>
      rw [b,if_neg (by decide : ¬false = true)] at h
      obtain ⟨_,p,t⟩ := bindStep h
      cases t
      exact .gate p

theorem bodySound (s : Signals) (n : Nat) (xs ys : Text)
    (h : body s n xs = some ys) : LowerBody s xs ys := by
  induction n generalizing s xs ys with
  | zero =>
    cases xs with
    | nil => contradiction
    | cons op xs =>
      rw [body] at h
      by_cases endmark : op = "endmodule"
      · subst op
        cases xs with
        | nil => cases h; exact .done
        | cons => contradiction
      · rw [if_neg endmark] at h; contradiction
  | succ n ih =>
    cases xs with
    | nil => contradiction
    | cons op xs =>
      rw [body] at h
      by_cases endmark : op = "endmodule"
      · subst op
        cases xs with
        | nil => cases h; exact .done
        | cons => contradiction
      · rw [if_neg endmark] at h
        obtain ⟨⟨tokens,rest⟩,e,b⟩ := bindStep h
        obtain ⟨⟨next,out⟩,c,g⟩ := bindStep b
        obtain ⟨tail,t,r⟩ := bindStep g
        cases r
        exact .more e (commandSound _ _ _ _ _ c) (ih next rest tail t)

theorem sound (flat scalar : Text) (h : scalarize flat = some scalar) : Lowers flat scalar := by
  match flat with
  | [] | [_] | [_,_] => contradiction
  | op :: name :: left :: xs =>
    dsimp only [scalarize] at h
    by_cases opEq : op = "module"
    · subst op
      rw [if_pos rfl] at h
      by_cases leftEq : left = "("
      · subst left
        rw [if_pos rfl] at h
        obtain ⟨⟨pins,rest⟩,p,b⟩ := bindStep h
        cases rest with
        | nil => contradiction
        | cons sep tail =>
          dsimp only at b
          by_cases sepEq : sep = ";"
          · subst sep
            rw [if_pos rfl] at b
            obtain ⟨⟨s,decls⟩,d,j⟩ := bindStep b
            obtain ⟨out,g,r⟩ := bindStep j
            cases r
            exact .moduleBody p d (bodySound _ _ _ _ g)
          · rw [if_neg sepEq] at b; contradiction
      · rw [if_neg leftEq] at h; contradiction
    · rw [if_neg opEq] at h; contradiction

end Hierarchy.Packed
