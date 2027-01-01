import ConeLiterals

namespace Parity
open HDL Scaled

-- The first bit records the constant part. Each bucket holds the names
-- that have occurred an odd number of times so far.
abbrev State := Bool × Tree String

private def toggle (x : String) : Names → Names
  | [] => [x]
  | y::ys => if x = y then ys else y :: toggle x ys

private def visit (x : String) : Nat → Tree String → Tree String
  | _, .leaf xs => .leaf (toggle x xs)
  | k, .fork l r =>
    if k % 2 = 0 then .fork (visit x (k/2) l) r else .fork l (visit x (k/2) r)

def collect : Term → State → Option State
  | .ref i, p => some (p.1,visit i (code i) p.2)
  | .bit b, p => some (Bool.xor b p.1,p.2)
  | .inv a, p => collect a (!p.1,p.2)
  | .bin k a b, p => if k = 7 then (collect a p).bind (collect b) else none
  | .mux _ _ _, _ => none

private def bucket (s : Values) : Names → Bool
  | [] => false
  | x::xs => Bool.xor (s x) (bucket s xs)

private def total (s : Values) : Tree String → Bool
  | .leaf xs => bucket s xs
  | .fork l r => Bool.xor (total s l) (total s r)

def value (s : Values) (p : State) := Bool.xor p.1 (total s p.2)

private theorem commute (a b c : Bool) :
    Bool.xor a (Bool.xor b c) = Bool.xor b (Bool.xor a c) := by
  cases a <;> cases b <;> cases c <;> rfl

private theorem toggled (s : Values) (x : String) (xs : Names) :
    bucket s (toggle x xs) = Bool.xor (s x) (bucket s xs) := by
  induction xs with
  | nil => rfl
  | cons y ys ih =>
    by_cases e : x = y
    · subst y
      rw [toggle,if_pos rfl,bucket]
      cases s x <;> cases bucket s ys <;> rfl
    · rw [toggle,if_neg e,bucket,ih,bucket,commute]

private theorem visited (s : Values) (x : String) (k : Nat) (t : Tree String) :
    total s (visit x k t) = Bool.xor (s x) (total s t) := by
  induction t generalizing k with
  | leaf xs => exact toggled s x xs
  | fork l r hl hr =>
    by_cases e : k % 2 = 0
    · rw [visit,if_pos e,total,hl,total]
      cases s x <;> cases total s l <;> cases total s r <;> rfl
    · rw [visit,if_neg e,total,hr,total,commute]

theorem collected (s : Values) (t : Term) (p q : State) (h : collect t p = some q) :
    value s q = Bool.xor (eval s t) (value s p) := by
  induction t generalizing p q with
  | ref i =>
    cases h
    change Bool.xor p.1 (total s (visit i (code i) p.2)) =
      Bool.xor (s i) (Bool.xor p.1 (total s p.2))
    rw [visited,commute]
  | bit b =>
    cases h
    change Bool.xor (Bool.xor b p.1) (total s p.2) = Bool.xor b (Bool.xor p.1 (total s p.2))
    cases b <;> cases p.1 <;> cases total s p.2 <;> rfl
  | inv a ih =>
    rw [ih (!p.1,p.2) q h,eval]
    change Bool.xor (eval s a) (Bool.xor (!p.1) (total s p.2)) =
      Bool.xor (!(eval s a)) (Bool.xor p.1 (total s p.2))
    cases eval s a <;> cases p.1 <;> cases total s p.2 <;> rfl
  | mux _ _ _ => contradiction
  | bin k a b ha hb =>
    rw [collect] at h
    by_cases e : k = 7
    · subst k
      rw [if_pos rfl] at h
      cases l : collect a p with
      | none => rw [l] at h; contradiction
      | some r =>
        rw [l] at h
        rw [hb r q h,ha p r l,eval]
        cases eval s a <;> cases eval s b <;> cases value s p <;> rfl
    · rw [if_neg e] at h; contradiction

private def cleared : Tree String → Bool
  | .leaf xs => xs.isEmpty
  | .fork l r => cleared l && cleared r

private theorem zero (s : Values) (t : Tree String) (h : cleared t = true) :
    total s t = false := by
  induction t with
  | leaf xs => cases xs <;> first | rfl | contradiction
  | fork l r hl hr =>
    rw [total,hl (both h).1,hr (both h).2]
    rfl

-- Fold the two terms into one table. Equality requires an even count
-- for every complete input name and for the constant bit.
def affine (a b : Term) :=
  match collect (.bin 7 a b) (false,empty 8) with
  | some (false,t) => cleared t
  | _ => false

private theorem affineEq (a b : Term) (h : affine a b = true) (s : Values) :
    eval s a = eval s b := by
  unfold affine at h
  cases e : collect (.bin 7 a b) (false,empty 8) with
  | none => rw [e] at h; contradiction
  | some q =>
    obtain ⟨c,t⟩ := q
    rw [e] at h
    cases c with
    | true => contradiction
    | false =>
      have ok := collected s _ _ _ e
      change Bool.xor false (total s t) = Bool.xor (Bool.xor (eval s a) (eval s b)) false at ok
      rw [zero s t h] at ok
      cases ha : eval s a <;> cases hb : eval s b <;> rw [ha,hb] at ok <;>
        first | rfl | contradiction

-- Use the direct input of the outer AND as the enable. The actual
-- export is the second argument of the independent comparison.
private def enable : Term → Option String
  | .bin 3 (.ref x) _ => some x
  | .bin 3 _ (.ref x) => some x
  | _ => none

-- Only ANDs directly gated by this input can be removed. Any other
-- operator outside the affine fragment still fails the collection.
private def fixBit (g : String) (v : Bool) : Term → Term
  | .ref x => if x = g then .bit v else .ref x
  | .bit b => .bit b
  | .inv a => .inv (fixBit g v a)
  | .bin k a b =>
    if k = 3 ∧ a = .ref g then if v then fixBit g v b else .bit false
    else if k = 3 ∧ b = .ref g then if v then fixBit g v a else .bit false
    else .bin k (fixBit g v a) (fixBit g v b)
  | .mux a b c => .mux a b c

private theorem restored (s : Values) (g : String) (t : Term) :
    eval s (fixBit g (s g) t) = eval s t := by
  induction t with
  | bit _ | mux _ _ _ => rfl
  | ref x =>
    rw [fixBit]
    by_cases h : x = g
    · rw [if_pos h,h]; rfl
    · rw [if_neg h]
  | inv a ih => rw [fixBit,eval,ih,eval]
  | bin k a b ha hb =>
    rw [fixBit]
    by_cases left : k = 3 ∧ a = .ref g
    · rw [if_pos left,eval,left.1,left.2,eval]
      cases h : s g
      · rfl
      · rw [h] at hb
        exact hb
    rw [if_neg left]
    by_cases right : k = 3 ∧ b = .ref g
    · rw [if_pos right,eval,right.1,right.2,eval]
      cases h : s g
      · cases eval s a <;> rfl
      · rw [h] at ha
        rw [if_pos rfl,ha]
        cases eval s a <;> rfl
    rw [if_neg right,eval,ha,hb,eval]

def same (a b : Term) :=
  match enable b <|> enable a with
  | none => affine a b
  | some g => affine (fixBit g false a) (fixBit g false b) &&
              affine (fixBit g true a) (fixBit g true b)

theorem matched (a b : Term) (h : same a b = true) (s : Values) :
    eval s a = eval s b := by
  unfold same at h
  cases ok : (enable b <|> enable a) with
  | none => rw [ok] at h; exact affineEq a b h s
  | some g =>
    rw [ok] at h
    rw [← restored s g a,← restored s g b]
    cases s g
    · exact affineEq _ _ (both h).1 s
    · exact affineEq _ _ (both h).2 s
end Parity
