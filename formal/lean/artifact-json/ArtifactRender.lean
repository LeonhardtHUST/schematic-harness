import ArtifactScan

namespace Wide.Render
open Artifact HDL Temporal
set_option maxHeartbeats 40000000
set_option maxRecDepth 65536

-- The workbench emits long arrays of components and observations. Check
-- a proposed parse by printing its tokens, then use emitted to recover the
-- original grammar result with any following suffix.
def elements (stop : String) (emit : α → Stream → Stream) : List α → Stream → Stream
  | [], r => stop :: r
  | x::xs, r => emit x (if xs.isEmpty then stop::r else "," :: elements stop emit xs r)

theorem elementsEq (stop : String)
    (h : ∀ r, (optionalToken ",").run (stop :: r) = some (false,stop :: r))
    (g : Grammar α) (emit : α → Stream → Stream) (ok : α → Bool)
    (p : ∀ x r, ok x = true → g.run (emit x r) = some (x,r))
    (xs : List α) (r : Stream) (n : Nat) (ne : xs ≠ []) (len : xs.length ≤ n)
    (check : all ok xs = true) :
    (items g n).run (elements stop emit xs r) = some (xs,stop::r) := by
  induction xs generalizing n with
  | nil => exact False.elim (ne rfl)
  | cons x xs ih =>
    cases n with
    | zero => exact False.elim (Nat.not_succ_le_zero _ len)
    | succ n =>
      have small := Nat.le_of_succ_le_succ len
      rw [items,elements]
      apply runBind (p _ _ (both check).1)
      cases xs with
      | nil =>
        apply runBind (h _)
        rfl
      | cons y ys =>
        apply runBind (show (optionalToken ",").run
            (","::elements stop emit (y::ys) r) = some (true,elements stop emit (y::ys) r) from rfl)
        apply runBind (ih n (by intro e; cases e) small (both check).2)
        rfl

def quote (s : String) := String.mk ('"'::s.data)
def named (f : Value → Stream → Stream) (x : String × Value) (r : Stream) :=
  quote x.1 :: ":" :: f x.2 r

def emit : Nat → Value → Stream → Stream
  | 0, _, r => r
  | _+1, .str s, r => quote s::r
  | _+1, .yes, r => "true"::r
  | _+1, .num _, r => r
  | n+1, .obj xs, r => "{"::elements "}" (named (emit n)) xs r
  | n+1, .arr xs, r => "["::elements "]" (emit n) xs r

def unique (xs : Names) := if xs.length ≤ 32 then distinct xs else (Scaled.index Scaled.code xs).2

theorem uniqueEq (xs : Names) : unique xs = distinct xs := by
  rw [unique,Scaled.dedup]
  by_cases e : xs.length ≤ 32
  · rw [if_pos e]
  rw [if_neg e]

-- Every object still checks its own key list. Generated diagram members
-- contain strings and the ground marker true. This fast path declines
-- numeric values, for which complete can still use the parser directly.
def ok : Nat → Value → Bool
  | 0, _ => false
  | _+1, .str _ | _+1, .yes => true
  | _+1, .num _ => false
  | n+1, .obj xs => decide (xs.length ≤ fuel) && (unique (xs.map Prod.fst) && all (fun x => ok n x.2) xs)
  | n+1, .arr xs => decide (xs.length ≤ fuel) && all (ok n) xs

theorem reads (s : String) (r : Stream) :
    stringVal.run (quote s :: r) = some (s,r) := by cases s; rfl

theorem memberRun (d : Nat)
    (p : ∀ x r, ok d x = true → (value d).run (emit d x r) = some (x,r))
    (x : String × Value) (r : Stream) (h : ok d x.2 = true) :
    (member (value d)).run (named (emit d) x r) = some (x,r) := by
  unfold member named
  apply runBind (reads x.1 _)
  apply runBind (show (want ":").run (":"::emit d x.2 r) = some ((),emit d x.2 r) from rfl)
  apply runBind (p _ _ h)
  rfl

theorem arrayStart (d : Nat) (x : Value) (r : Stream) (h : ok d x = true) :
    (optionalToken "]").run (emit d x r) = some (false,emit d x r) := by
  cases d with
  | zero => contradiction
  | succ n =>
    cases x <;> first | rfl | contradiction

theorem arrRun {depth : Nat} {ts r : Stream} {xs : List Value}
    (a : (items (value depth) fuel).run ts = some (xs,"]"::r))
    (b : (optionalToken "]").run ts = some (false,ts)) :
    (value (depth+1)).run ("["::ts) = some (.arr xs,r) := by
  rw [value,seq,show (optionalToken "{").run ("["::ts) = some (false,"["::ts) from rfl]
  dsimp only [Option.bind]
  rw [if_neg (by decide : false ≠ true),seq,show look.run ("["::ts) = some ("[","["::ts) from rfl]
  dsimp only [Option.bind]
  rw [if_pos (show ("[" == "[") = true from rfl)]
  apply runBind
    (p:=array (value depth))
    (x:=xs) (r:=r)
  · unfold array
    apply runBind (show (want "[").run ("["::ts) = some ((),ts) from rfl)
    apply runBind b
    apply runBind a
    rfl
  · rfl

theorem emitted (d : Nat) (x : Value) (r : Stream) (h : ok d x = true) :
    (value d).run (emit d x r) = some (x,r) := by
  induction d generalizing x r with
  | zero => contradiction
  | succ n ih =>
    cases x with
    | num k => contradiction
    | yes => rfl
    | str s => cases s; rfl
    | obj xs =>
      cases xs with
      | nil => rfl
      | cons x xs =>
        rw [ok] at h
        apply objRun
        · exact elementsEq "}" (fun _ => rfl) (member (value n)) (named (emit n))
            (fun x => ok n x.2) (memberRun n ih) (x::xs) r fuel (by intro e; cases e)
            (of_decide_eq_true (both h).1) (both (both h).2).2
        · rfl
        rw [← uniqueEq]
        exact (both (both h).2).1
    | arr xs =>
      cases xs with
      | nil => rfl
      | cons x xs =>
        rw [ok] at h
        apply arrRun
        · exact elementsEq "]" (fun _ => rfl) (value n) (emit n) (ok n)
            ih (x::xs) r fuel (by intro e; cases e)
            (of_decide_eq_true (both h).1) (both h).2
        rw [elements]
        exact arrayStart _ _ _ (both (both h).2).1

end Wide.Render

namespace Wide
open Artifact HDL Temporal Render
set_option maxHeartbeats 40000000
set_option maxRecDepth 65536

theorem printedMember {x : String × Value} {ts rest : Stream}
    (a : Render.ok 9 x.2 = true) (b : named (emit 9) x rest = ts) :
    (member (value 9)).run ts = some (x,rest) := by
  rw [←b]
  exact memberRun _ (emitted _) _ _ a

theorem complete : finish grammar doc.2.1 = some doc.2.2 := by
  apply obj (depth := 9)
  · change (items (member (value 9)) fuel).run (suffix 0) =
      some ([atKey 0,atKey 1,atKey 2,atKey 3,atKey 4,atKey 5,atKey 6,atKey 7,atKey 8,atKey 9],["}"])
    apply cons (suffix 1)
    · artifactEq
    apply cons (suffix 2)
    · artifactEq
    apply cons (suffix 3)
    · artifactEq
    apply cons (suffix 4)
    · artifactEq
    apply cons (suffix 5)
    · first
      | apply printedMember
        · artifactEq
        artifactEq
      | temporalEq
    apply cons (suffix 6)
    · first
      | apply printedMember
        · artifactEq
        artifactEq
      | temporalEq
    apply cons (suffix 7)
    · first
      | apply printedMember
        · artifactEq
        artifactEq
      | temporalEq
    apply cons (suffix 8)
    · first
      | apply printedMember
        · artifactEq
        artifactEq
      | temporalEq
    apply cons (suffix 9)
    · artifactEq
    apply last
    artifactEq
  · temporalEq
  · temporalEq
end Wide
