import ConeIndex
import PinLogic

namespace ConeLookup
open HDL Scaled Pins

-- Test a driver against all observed and internal uses in one index.
def used (tree : Tree String) (idle : Names) (gnd : String) (g : Gate) :=
  if has g.id idle then !present g.net (code g.net) tree && all (· == gnd) g.args
  else present g.net (code g.net) tree

theorem usage (ns idle : Names) (gnd : String) (gs : List Gate) :
    all (used (index code ns).1 idle gnd) gs =
      all (fun g => if has g.id idle then !has g.net ns && all (· == gnd) g.args else has g.net ns) gs := by
  induction gs with
  | nil => rfl
  | cons g gs ih =>
    rw [all,all,ih,used,indexed code ns g.net]

-- The same bucket can hold different names or multiple values of the same
-- name. Insertion is from the right, so the first matching pair wins.
abbrev Bucket := Tree (String × String)
def findPair (x : String) : Nat → Bucket → Option String
  | _, .leaf ps => ps.lookup x
  | k, .fork l r => if k % 2 = 0 then findPair x (k/2) l else findPair x (k/2) r

theorem emptyLookup (x : String) (k depth : Nat) : findPair x k (empty depth) = none := by
  induction depth generalizing k with
  | zero => rfl
  | succ _ ih =>
    rw [empty,findPair]
    by_cases e : k % 2 = 0
    · rw [if_pos e, ih]
    · rw [if_neg e, ih]

theorem writeLookup (x y z : String) (i j : Nat) (t : Bucket) (ok : x = y → i = j) :
    findPair x i (Scaled.insert (y,z) j t) = if x == y then some z else findPair x i t := by
  induction t generalizing i j with
  | leaf ps =>
    rw [Scaled.insert,findPair,findPair,List.lookup]
    cases x == y <;> rfl
  | fork l r hl hr =>
    rw [Scaled.insert]
    by_cases e : j % 2 = 0 <;> by_cases f : i % 2 = 0
    · rw [if_pos e,findPair,findPair,if_pos f,if_pos f]
      exact hl _ _ (fun h => congrArg (· / 2) (ok h))
    · rw [if_pos e,findPair,findPair,if_neg f,if_neg f,if_neg]
      intro h; exact f (ok ((beq_iff_eq _ _).mp h) ▸ e)
    · rw [if_neg e,findPair,findPair,if_pos f,if_pos f,if_neg]
      intro h; exact e (ok ((beq_iff_eq _ _).mp h) ▸ f)
    · rw [if_neg e,findPair,findPair,if_neg f,if_neg f]
      exact hr _ _ (fun h => congrArg (· / 2) (ok h))

def get (ps : Pairs) (x : String) := findPair x (code x) (index (fun p => code p.1) ps).1

theorem getEq (ps : Pairs) (x : String) : get ps x = ps.lookup x := by
  induction ps with
  | nil => exact emptyLookup x _ _
  | cons p ps ih =>
    obtain ⟨y,z⟩ := p
    change findPair x (code x) (Scaled.insert (y,z) (code y) (index (fun p => code p.1) ps).1) = _
    rw [writeLookup _ _ _ _ _ _ (congrArg code),List.lookup,← ih]
    cases x == y <;> rfl

-- Pointwise equality for Option needs no function extensionality.
private theorem mapLoopEq {α β : Type} {f g : α → Option β} (h : ∀ i, f i = g i)
    (xs : List α) (acc : List β := []) :
    List.mapM.loop f xs acc = List.mapM.loop g xs acc := by
  induction xs generalizing acc with
  | nil => rfl
  | cons x xs ih =>
    rw [List.mapM.loop,List.mapM.loop,h x]
    cases g x with
    | none => rfl
    | some y => exact ih (y::acc)

theorem mapEq {α β : Type} {f g : α → Option β} (h : ∀ i, f i = g i) (xs : List α) :
    xs.mapM f = xs.mapM g := mapLoopEq h xs

def fastExpr (sources : Pairs) (g : Gate) : Option Net := do
  let args ← g.args.mapM (get sources)
  match args with
  | [a] => return ("@" ++ g.id, .inv (.ref a))
  | [a,b] => return ("@" ++ g.id, .bin (gateOp g.op) (.ref a) (.ref b))
  | _ => none

theorem exprEq (ps : Pairs) (g : Gate) : fastExpr ps g = expr ps g := by
  have h : g.args.mapM (get ps) = g.args.mapM ps.lookup := mapEq (getEq ps) g.args
  rw [fastExpr,expr,h]
  cases g.args.mapM ps.lookup with
  | none => rfl
  | some xs => cases xs with
    | nil => rfl
    | cons _ xs => cases xs with
      | nil => rfl
      | cons _ xs => cases xs <;> rfl

def fastAdapted (names : Pairs) (k : String) : Option String := do
  let x ← get names k
  guard (identifier (ascii x) && !reserved x)
  if identifier (ascii k) && !reserved k then guard (x == k)
  return x

theorem adaptEq (ps : Pairs) (k : String) : fastAdapted ps k = adapted ps k := by
  rw [fastAdapted,adapted,getEq]

def fastOut (ps : Pairs) (p : String × String) : Option Net := do
  let driver ← get ps p.2
  return (p.1,Term.ref driver)

theorem outputsEq (ps : Pairs) (ys : Pairs) :
    ys.mapM (fastOut ps) = ys.mapM (fun (y,n) => do
      let driver ← ps.lookup n
      return (y,Term.ref driver)) := by
  apply mapEq
  intro p
  obtain ⟨y,n⟩ := p
  rw [fastOut,getEq]

-- Parse the entire label list before checking key uniqueness. Rebuilding
-- the list of keys for every suffix makes this check quadratic.
def uniq (xs : Names) := (index code xs).2

def rawPairs : Names → Option Pairs
  | [] => some []
  | a::b::rest => ((a,b) :: ·) <$> rawPairs rest
  | _ => none

def checkedPairs (xs : Names) : Option Pairs := do
  let ps ← rawPairs xs
  guard (uniq (ps.map Prod.fst))
  return ps

theorem pairsEq (xs : Names) : checkedPairs xs = pairs xs := by
  match xs with
  | [] => rfl
  | [_] => rfl
  | a::b::rest =>
    rw [pairs, ← pairsEq rest, checkedPairs, checkedPairs, rawPairs]
    cases rawPairs rest with
    | none => rfl
    | some ps =>
      change (do guard (uniq (((a,b)::ps).map Prod.fst)); pure ((a,b)::ps) : Option Pairs) =
        (do let ys ← (do guard (uniq (ps.map Prod.fst)); pure ps)
            guard (!has a (ys.map Prod.fst)); pure ((a,b)::ys))
      rw [uniq, uniq, dedup, dedup]
      change (do guard (!has a (ps.map Prod.fst) && distinct (ps.map Prod.fst)); pure ((a,b)::ps) : Option Pairs) = _
      cases distinct (ps.map Prod.fst) with
      | false => cases has a (ps.map Prod.fst) <;> rfl
      | true =>
        change _ = (do guard (!has a (ps.map Prod.fst)); pure ((a,b)::ps) : Option Pairs)
        cases has a (ps.map Prod.fst) <;> rfl

end ConeLookup
