import HierarchySyntax
namespace Hierarchy

private def decimal (n : Nat) : List Char → Option Nat
  | [] => some n
  | c :: cs =>
    if HDL.digit c.toNat then decimal (10*n + (c.toNat-48)) cs else none

def atom (env : Env) (token : String) : Option Nat :=
  match env.lookup token with
  | some n => some n
  | none => if token.data.isEmpty then none else decimal 0 token.data

-- Natural subtraction is guarded; every intermediate value is checked,
-- including intermediate sums subsequently reduced by subtraction.
def evalTail (env : Env) (a : Nat) : Text → Option Nat
  | [] => some a
  | [_] => none
  | op :: token :: rest =>
    match atom env token with
    | none => none
    | some b =>
      if op = "+" then
        if a+b ≤ 65535 then evalTail env (a+b) rest else none
      else if op = "-" then
        if b ≤ a then evalTail env (a-b) rest else none
      else none

def eval (env : Env) : Text → Option Nat
  | t :: rest => evalTail env 0 ("+" :: t :: rest)
  | [] => none

-- Declarative, left-to-right expression semantics over bounded integers.
inductive Computes (env : Env) : Nat → Text → Nat → Prop where
  | stop {n} : Computes env n [] n
  | add {a token b ts z} : atom env token = some b → a+b ≤ 65535 →
      Computes env (a+b) ts z → Computes env a ("+" :: token :: ts) z
  | sub {a token b ts z} : atom env token = some b → b ≤ a →
      Computes env (a-b) ts z → Computes env a ("-" :: token :: ts) z

private theorem splitTail (env : Env) (a : Nat) (op token : String) (rest : Text) :
    evalTail env a (op :: token :: rest) =
      match atom env token with
      | none => none
      | some b =>
        if op = "+" then
          if a+b ≤ 65535 then evalTail env (a+b) rest else none
        else if op = "-" then
          if b ≤ a then evalTail env (a-b) rest else none
        else none := rfl

theorem tailSound (env : Env) (a : Nat) (ts : Text) (z : Nat)
    (h : evalTail env a ts = some z) : Computes env a ts z := by
  match ts with
  | [] => cases h; exact .stop
  | [_] => contradiction
  | op :: token :: rest =>
    rw [splitTail] at h
    cases k : atom env token with
    | none => rw [k] at h; contradiction
    | some b =>
      rw [k] at h
      dsimp only at h
      by_cases e : op = "+"
      · subst op
        rw [if_pos rfl] at h
        by_cases bound : a+b ≤ 65535
        · rw [if_pos bound] at h
          exact .add k bound (tailSound env _ rest z h)
        · rw [if_neg bound] at h; contradiction
      · rw [if_neg e] at h
        by_cases m : op = "-"
        · subst op
          rw [if_pos rfl] at h
          by_cases bound : b ≤ a
          · rw [if_pos bound] at h
            exact .sub k bound (tailSound env _ rest z h)
          · rw [if_neg bound] at h; contradiction
        · rw [if_neg m] at h; contradiction

theorem tailComplete {env : Env} {a : Nat} {ts : Text} {z : Nat} (h : Computes env a ts z) :
    evalTail env a ts = some z := by
  induction h with
  | stop => rfl
  | add e b _ ih =>
    rw [splitTail,e]; dsimp only
    rw [if_pos rfl,if_pos b,ih]
  | sub e b _ ih =>
    rw [splitTail,e]; dsimp only
    rw [if_neg (by decide : "-" ≠ "+"),if_pos rfl,if_pos b,ih]

private def defaultsCore (params : Env) (env : Env) : Bindings → Option Env
  | [] => some env
  | (key,expr) :: more => do
    let n ← match params.lookup key with
      | some value => some value
      | none => eval env expr
    defaultsCore params ((key,n)::env) more

def defaults (params env : Env) (defs : Bindings) : Option Env := do
  let keys := defs.map Prod.fst
  let overrides := params.map Prod.fst
  guard (keys.eraseDups.length == keys.length && overrides.eraseDups.length == overrides.length)
  guard (params.all fun p => keys.contains p.1 && p.2 ≤ 65535)
  defaultsCore params env defs

example : defaults [("TYPO",2)] [] [("W",["4"])] = none := by decide
example : defaults [("W",2),("W",3)] [] [("W",["4"])] = none := by decide
example : defaults [("W",65536)] [] [("W",["4"])] = none := by decide

def relation (op : String) (x y : Nat) : Option Bool :=
  match op with
  | "==" => some (x == y)
  | "!=" => some (x != y)
  | "<" => some (x < y)
  | ">" => some (x > y)
  | "<=" => some (x ≤ y)
  | ">=" => some (x ≥ y)
  | _ => none

def condition (env : Env) (xs : Text) : Option Bool := do
  let (left,rest) := xs.span (fun t => !["==","!=","<","<=",">",">="].contains t)
  let x ← eval env left
  match rest with
  | [] => some (x != 0)
  | op :: right => relation op x (← eval env right)

-- The same ordinal can enumerate an ascending or a descending genvar.
def indices (first : Nat) (up : Bool) : Nat → List Nat
  | 0 => []
  | n+1 => first :: indices (if up then first+1 else first-1) up n

theorem count (first n : Nat) (up : Bool) : (indices first up n).length = n := by
  induction n generalizing first with
  | zero => rfl
  | succ n ih => exact congrArg Nat.succ (ih _)

private theorem shift (first i : Nat) : first-1-i = first-(i+1) := by
  cases first with
  | zero => rw [Nat.zero_sub,Nat.zero_sub]
  | succ k => rw [Nat.succ_sub_succ_eq_sub,Nat.succ_sub_succ_eq_sub]; rfl

theorem index (first n i : Nat) (up : Bool) (h : i < n) :
    (indices first up n).get? i = some (if up then first+i else first-i) := by
  induction n generalizing first i with
  | zero => exact False.elim (Nat.not_lt_zero i h)
  | succ n ih =>
    cases i with
    | zero => cases up <;> rfl
    | succ i =>
      rw [indices,List.get?_cons_succ,ih _ _ (Nat.lt_of_succ_lt_succ h)]
      cases up
      · change some (first-1-i) = some (first-(i+1))
        rw [shift]
      · change some (first+1+i) = some (first+(i+1))
        rw [Nat.add_assoc, Nat.add_comm 1]

def unroll (env : Env) (spec : Loop) : Option (List Nat) := do
  let lo ← eval env spec.first
  let hi ← eval env spec.limit
  let up := spec.op == "<" || spec.op == "<="
  let extra := if spec.op == "<=" || spec.op == ">=" then 1 else 0
  let n := if up then hi + extra - lo else lo + extra - hi
  guard (n > 0 && n ≤ 256)
  return indices lo up n

end Hierarchy
