import Validation
namespace Scaled
open HDL

-- The low eight bits choose a bucket. Collisions are harmless because each
-- leaf checks the original element (including the RHS of a net equation).
inductive Tree (α : Type) where
  | leaf (xs : List α)
  | fork (left right : Tree α)

def code (s : String) := s.data.foldl (fun n c => (31 * n + c.toNat) % 256) 0

def empty : Nat → Tree α
  | 0 => .leaf []
  | n+1 => .fork (empty n) (empty n)

def present [DecidableEq α] (x : α) : Nat → Tree α → Bool
  | _, .leaf xs => has x xs
  | k, .fork l r => if k % 2 = 0 then present x (k/2) l else present x (k/2) r

def insert (x : α) : Nat → Tree α → Tree α
  | _, .leaf xs => .leaf (x::xs)
  | k, .fork l r =>
    if k % 2 = 0 then .fork (insert x (k/2) l) r else .fork l (insert x (k/2) r)

theorem hit [DecidableEq α] (x : α) (k : Nat) (t : Tree α) :
    present x k (insert x k t) = true := by
  induction t generalizing k with
  | leaf xs => exact if_pos rfl
  | fork l r hl hr =>
    by_cases e : k % 2 = 0
    · rw [insert,if_pos e,present,if_pos e]; exact hl _
    · rw [insert,if_neg e,present,if_neg e]; exact hr _

theorem miss [DecidableEq α] (x y : α) (k j : Nat) (t : Tree α) (ne : x ≠ y) :
    present x k (insert y j t) = present x k t := by
  induction t generalizing k j with
  | leaf xs => exact if_neg ne
  | fork l r hl hr =>
    by_cases e : j % 2 = 0
    · rw [insert,if_pos e,present,present]
      by_cases f : k % 2 = 0
      · rw [if_pos f,if_pos f]; exact hl _ _
      · rw [if_neg f,if_neg f]
    · rw [insert,if_neg e,present,present]
      by_cases f : k % 2 = 0
      · rw [if_pos f,if_pos f]
      · rw [if_neg f,if_neg f]; exact hr _ _

theorem initial [DecidableEq α] (x : α) (k depth : Nat) :
    present x k (empty depth) = false := by
  induction depth generalizing k with
  | zero => rfl
  | succ _ ih =>
    rw [empty,present]
    by_cases e : k % 2 = 0
    · rw [if_pos e,ih]
    · rw [if_neg e,ih]

def indexes [DecidableEq α] (key : α → Nat) (t : Tree α) (xs : List α) :=
  ∀ x, present x (key x) t = has x xs

theorem extend [DecidableEq α] (key : α → Nat) (t : Tree α) (xs : List α)
    (ok : indexes key t xs) (x : α) : indexes key (insert x (key x) t) (x::xs) := by
  intro y
  rw [has]
  by_cases e : y = x
  · subst y; rw [hit,if_pos rfl]
  · rw [if_neg e,miss _ _ _ _ _ e,ok y]

def index [DecidableEq α] (key : α → Nat) : List α → Tree α × Bool
  | [] => (empty 8,true)
  | x::xs =>
    let prev := index key xs
    (insert x (key x) prev.1, (!present x (key x) prev.1) && prev.2)

theorem indexed [DecidableEq α] (key : α → Nat) (xs : List α) :
    indexes key (index key xs).1 xs := by
  induction xs with
  | nil => exact fun x => initial x _ _
  | cons x xs ih => exact extend key _ _ ih x

theorem dedup (xs : Names) : (index code xs).2 = distinct xs := by
  induction xs with
  | nil => rfl
  | cons x xs ih => change (!present x _ _ && _) = _; rw [distinct,indexed code xs x,ih]

theorem mkSubset [DecidableEq α] (xs ys : List α)
    (h : ∀ i, i ∈ xs → i ∈ ys) : subset xs ys = true := by
  induction xs with
  | nil => rfl
  | cons i xs ih =>
    change (has i ys && subset xs ys) = true
    rw [listed _ _ (h i (.head _)), ih (fun j m => h j (.tail _ m))]
    rfl

def included [DecidableEq α] (key : α → Nat) (xs ys : List α) :=
  all (fun x => present x (key x) (index key ys).1) xs

theorem inclusion [DecidableEq α] (key : α → Nat) (xs ys : List α) :
    included key xs ys = subset xs ys := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    change (present x _ _ && included key xs ys) = (has x ys && subset xs ys)
    rw [indexed key ys x,ih]

def fastSet [DecidableEq α] (key : α → Nat) (xs ys : List α) :=
  included key xs ys && included key ys xs

theorem sets [DecidableEq α] (key : α → Nat) (xs ys : List α) :
    fastSet key xs ys = equalSet xs ys := by
  rw [fastSet,inclusion,inclusion,equalSet]

def known (t : Tree String) : Term → Bool
  | .ref id => present id (code id) t
  | .bit _ => true
  | .inv e => known t e
  | .bin _ a b => known t a && known t b
  | .mux a b c => known t a && (known t b && known t c)

theorem dependencies (t : Tree String) (ns : Names) (ok : indexes code t ns) (e : Term) :
    known t e = reads ns e := by
  induction e with
  | ref i => exact ok i
  | bit _ => rfl
  | inv _ ih => exact ih
  | bin _ a b ih jh => rw [known,reads,ih,jh]
  | mux a b c ih jh kh => rw [known,reads,ih,jh,kh]

def ordered (t : Tree String) : Program → Bool
  | [] => true
  | (d,e)::rest => !present d (code d) t &&
    (known t e && ordered (insert d (code d) t) rest)

theorem orderEq (t : Tree String) (ns : Names) (ok : indexes code t ns) (p : Program) :
    ordered t p = good ns p := by
  induction p generalizing t ns with
  | nil => rfl
  | cons g rest ih =>
    obtain ⟨d,e⟩ := g
    rw [ordered,good,ok d,dependencies _ _ ok,ih _ _ (extend _ _ _ ok d)]

def scheduled (m : Module) (p : Program) :=
  (index code (inputs m ++ outputs m ++ m.2.2.1)).2 &&
  ((index code ((equations m).map Prod.fst)).2 &&
  (fastSet code (outputs m ++ m.2.2.1) (p.map Prod.fst) &&
  (fastSet (fun e => code e.1) (equations m) p &&
  (ordered (index code (inputs m)).1 p && included code (outputs m) (after (inputs m) p)))))

theorem scheduling (m : Module) (p : Program) : scheduled m p = certified m p := by
  rw [scheduled,certified,dedup,dedup,sets,sets,orderEq _ _ (indexed _ _),inclusion]
end Scaled
