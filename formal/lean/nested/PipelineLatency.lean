import Pipeline
open HDL SV
namespace Pipeline

-- The feedback taps are checked as data. A span of order k links 2^k
-- accumulator stages. Neither state positions nor private names appear in
-- the external observation below.
def span (a : Spec) : Nat → Nat → Option Bit
  | 0, i => do
    let (x, j) ← a.feedback.get? i
    if i = j then some x else none
  | k+1, i => do
    let some (.state j) := span a k i | none
    span a k j

def cycles : Nat → Nat
  | 0 => 1
  | k+1 => cycles k + cycles k

abbrev Stimulus := Nat → Values
private def edge (s : Stimulus) (t : Nat) : Event := (some true,true,s t)

private def state (a : Spec) (q : Q) (s : Stimulus) : Nat → Q
  | 0 => q
  | n+1 => (sample a (state a q s n) (edge s n)).1

private theorem project {α β : Type} {xs : List α} {i : Nat} {x : α}
    (f : α → β) (h : xs.get? i = some x) : (xs.map f).get? i = some (f x) := by
  induction xs generalizing i with
  | nil => cases i <;> contradiction
  | cons y ys ih =>
    cases i with
    | zero => injection h with he; rw [he]; rfl
    | succ j => exact ih h

private def bit (q : Q) (i : Nat) := (q.get? i).getD false

private theorem updateAt (a : Spec) (q : Q) (e : Event) (i : Nat) (x : Bit)
    (h : span a 0 i = some x) :
    bit (sample a q e).1 i =
      if !e.2.1 then false else if e.1 == some true then
        Bool.xor (x.read q e.2.2) (bit q i) else bit q i := by
  rw [span] at h
  cases link : a.feedback.get? i with
  | none => rw [link] at h; contradiction
  | some v =>
    obtain ⟨b,j⟩ := v
    change (a.feedback.get? i).bind _ = _ at h
    rw [link] at h
    change (if i = j then some b else none) = some x at h
    by_cases ij : i = j
    · rw [if_pos ij] at h
      subst j
      cases h
      unfold sample bit
      dsimp only
      by_cases reset : (!e.2.1) = true
      · rw [if_pos reset,if_pos reset,project _ link]; rfl
      · rw [if_neg reset,if_neg reset]
        by_cases tick : (e.1 == some true) = true
        · rw [if_pos tick,if_pos tick,project _ link]; rfl
        · rw [if_neg tick,if_neg tick]
    · rw [if_neg ij] at h; contradiction

private theorem clocked (a : Spec) (q : Q) (s : Stimulus) (t i : Nat) (x : Bit)
    (h : span a 0 i = some x) :
    bit (state a q s (t+1)) i =
      Bool.xor (x.read (state a q s t) (s t)) (bit (state a q s t) i) :=
  updateAt a _ (edge s t) i x h

private theorem cancel (x y z : Bool) :
    Bool.xor (Bool.xor x y) (Bool.xor y z) = Bool.xor x z := by
  cases x <;> cases y <;> cases z <;> rfl

-- Over two consecutive spans, the middle stage's old bit contributes
-- twice. The other inputs to either span are completely unconstrained.
private theorem jump (a : Spec) (q : Q) (s : Stimulus) (t k i : Nat) (x : Bit)
    (h : span a k i = some x) :
    bit (state a q s (t + cycles k)) i =
      Bool.xor (x.read (state a q s t) (s t)) (bit (state a q s t) i) := by
  induction k generalizing t i x with
  | zero => exact clocked _ _ _ _ _ _ h
  | succ k ih =>
    rw [span] at h
    cases v : span a k i with
    | none => rw [v] at h; contradiction
    | some y =>
      rw [v] at h
      cases y with
      | input _ => contradiction
      | state j =>
        change span a k j = some x at h
        rw [cycles,← Nat.add_assoc,ih _ _ _ v,ih t _ _ v]
        change Bool.xor (bit (state a q s (t + cycles k)) j)
          (Bool.xor (bit (state a q s t) j) _) = _
        rw [ih t _ _ h,cancel]

-- One external requirement per output in port order. The flag toggles on
-- each edge. Data and auxiliary inputs enter opposite ends of their buses.
def delays (p : Request) : List (Nat × String) :=
  let k := if p.1 = "toggle" then 0 else if p.1 = "duo" then 1 else if p.1 = "tower" then 2 else 3
  let data := (List.range p.2).reverse.map fun i => (k, "data_" ++ toString i)
  if p.1 = "panel" then
    (0,"flag_0") :: data ++ (List.range 4).map (fun i => (3,"aux_" ++ toString i))
  else data

def covered (a : Spec) : List Nat → List (Nat × String) → Bool
  | [], [] => true
  | i::is, (k,x)::ds =>
    match span a k i with
    | some (.input y) => (x == y) && covered a is ds
    | _ => false
  | _, _ => false

private theorem path (a : Spec) (is : List Nat) (ds : List (Nat × String))
    (ok : covered a is ds = true) (j k : Nat) (x : String) (h : ds.get? j = some (k,x)) :
    ∃ i, is.get? j = some i ∧ span a k i = some (.input x) := by
  induction is generalizing ds j with
  | nil => cases ds <;> cases j <;> first | contradiction | cases ok
  | cons i is ih =>
    cases ds with
    | nil => contradiction
    | cons d ds =>
      obtain ⟨r,y⟩ := d
      rw [covered] at ok
      cases e : span a r i with
      | none => rw [e] at ok; contradiction
      | some b =>
        rw [e] at ok
        cases b with
        | state _ => contradiction
        | input z =>
          have both := HDL.both ok
          have same : y = z := eq_of_beq both.1
          subst z
          cases j with
          | zero =>
            change some (r,y) = some (k,x) at h
            cases h
            exact ⟨i,rfl,e⟩
          | succ j => exact ih ds both.2 j h

private def rises (s : Stimulus) : Nat → Nat → List Event
  | _, 0 => []
  | t, n+1 => edge s t :: rises s (t+1) n

private def outs (a : Spec) (q : Q) := a.taps.map (bit q)

private theorem last (a : Spec) (q : Q) (s : Stimulus) (t n : Nat) :
    (Sequential.trace (sample a) (state a q s t) (rises s t (n+1))).get? n =
      some (state a q s (t+(n+1)), outs a (state a q s (t+(n+1)))) := by
  induction n generalizing t with
  | zero => rfl
  | succ n ih =>
    rw [show t+(n+1+1) = (t+1)+(n+1) from (Nat.succ_add t (n+1)).symm]
    exact ih (t+1)

-- The first observation uses a hold event with reset inactive. Only
-- output bits before and after the requested rising edges are compared.
def probe (s : Stimulus) (k : Nat) : List Event :=
  (none,true,s 0) :: rises s 0 (cycles k)

def atPin (xs : List (Q × Q)) (n j : Nat) := (xs.get? n).bind fun p => p.2.get? j

def responds (p : Request) (history : Q → List Event → List (Q × Q) → Prop) : Prop :=
  ∀ (q : Q) (s : Stimulus) (j k : Nat) (x : String) (xs : List (Q × Q)),
    (delays p).get? j = some (k,x) → history q (probe s k) xs →
      ∃ b, atPin xs 0 j = some b ∧ atPin xs (cycles k) j = some (Bool.xor (s 0 x) b)

private theorem positive (k : Nat) : ∃ n, cycles k = n+1 := by
  induction k with
  | zero => exact ⟨0,rfl⟩
  | succ k ih =>
    obtain ⟨n,h⟩ := ih
    exact ⟨cycles k+n,by rw [cycles,show cycles k + n + 1 = cycles k + (n+1) from rfl,← h]⟩

theorem response (p : Request) (a : Spec) (ok : covered a a.taps (delays p) = true)
    (history : Q → List Event → List (Q × Q) → Prop)
    (replay : ∀ q es xs, history q es xs → xs = Sequential.trace (sample a) q es) :
    responds p history := by
  intro q s j k x xs h tr
  obtain ⟨i,tap,link⟩ := path a _ _ ok j k x h
  rw [replay _ _ _ tr]
  refine ⟨bit q i,project _ tap,?_⟩
  have result := jump a q s 0 k i _ link
  rw [Nat.zero_add] at result
  obtain ⟨n,ticks⟩ := positive k
  rw [ticks] at result
  unfold probe atPin
  rw [ticks]
  have fin := last a q s 0 n
  rw [Nat.zero_add] at fin
  change ((Sequential.trace _ (state a q s 0) (rises s 0 (n+1))).get? n).bind _ = _
  rw [fin]
  change ((a.taps.map (bit _)).get? j) = _
  rw [project _ tap,result]
  rfl

-- Two runs can differ at every input outside the bit under test.
-- For states, include the pre-edge sample so that connected segments
-- can use the entire upstream trace as their input.
private def track (a : Spec) (q : Q) (es : List Event) : Bit → List Bool
  | .input x => es.map (fun e => e.2.2 x)
  | .state i => bit q i :: (Sequential.trace (sample a) q es).map (fun v => bit v.1 i)

private def timing (es : List Event) := es.map (fun e => (e.1,e.2.1))

private theorem followOne (a : Spec) (i : Nat) (x : Bit) (h : span a 0 i = some x)
    (q r : Q) (es ds : List Event) (ctl : timing es = timing ds)
    (initial : bit q i = bit r i) (same : track a q es x = track a r ds x) :
    track a q es (.state i) = track a r ds (.state i) := by
  induction es generalizing ds q r with
  | nil =>
    cases ds with
    | nil => exact congrArg (fun b => [b]) initial
    | cons => contradiction
  | cons e es ih =>
    cases ds with
    | nil => contradiction
    | cons d ds =>
      have controls := List.cons.inj ctl
      have clocks := Prod.mk.inj controls.1
      have both : x.read q e.2.2 = x.read r d.2.2 ∧
          track a (sample a q e).1 es x = track a (sample a r d).1 ds x := by
        cases x <;> exact List.cons.inj same
      have next : bit (sample a q e).1 i = bit (sample a r d).1 i := by
        rw [updateAt _ _ _ i x h, updateAt _ _ _ i x h, clocks.1, clocks.2, initial, both.1]
      have rest := ih _ _ ds controls.2 next both.2
      exact (congr (congrArg List.cons initial) rest : _ :: _ = _ :: _)

private theorem follow (a : Spec) (q : Q) (es ds : List Event) (ctl : timing es = timing ds)
    (k i : Nat) (x : Bit) (h : span a k i = some x)
    (same : track a q es x = track a q ds x) :
    track a q es (.state i) = track a q ds (.state i) := by
  induction k generalizing i x with
  | zero => exact followOne a i x h q q es ds ctl rfl same
  | succ k ih =>
    rw [span] at h
    cases link : span a k i with
    | none => rw [link] at h; contradiction
    | some y =>
      rw [link] at h
      cases y with
      | input _ => contradiction
      | state j => exact ih i _ link (ih j x h same)

def isolated (p : Request) (history : Q → List Event → List (Q × Q) → Prop) : Prop :=
  ∀ (q : Q) (es ds : List Event) (xs ys : List (Q × Q)) (j k : Nat) (x : String),
    (delays p).get? j = some (k,x) → timing es = timing ds →
    es.map (fun e => e.2.2 x) = ds.map (fun e => e.2.2 x) →
    history q es xs → history q ds ys →
    xs.map (fun v => v.2.get? j) = ys.map (fun v => v.2.get? j)

private theorem onTap (a : Spec) (q : Q) (es : List Event) (j i : Nat)
    (h : a.taps.get? j = some i) :
    (Sequential.trace (sample a) q es).map (fun v => v.2.get? j) =
      ((Sequential.trace (sample a) q es).map (fun v => bit v.1 i)).map some := by
  induction es generalizing q with
  | nil => rfl
  | cons e es ih =>
    rw [Sequential.trace,List.map,List.map,List.map]
    exact congr (congrArg List.cons (project (bit (sample a q e).1) h)) (ih _)

theorem independent (p : Request) (a : Spec) (ok : covered a a.taps (delays p) = true)
    (history : Q → List Event → List (Q × Q) → Prop)
    (replay : ∀ q es xs, history q es xs → xs = Sequential.trace (sample a) q es) :
    isolated p history := by
  intro q es ds xs ys j k x h ctl same hx hy
  obtain ⟨i,tap,link⟩ := path a _ _ ok j k x h
  have result := follow a q es ds ctl k i _ link same
  rw [replay _ _ _ hx,replay _ _ _ hy,onTap a _ _ j i tap,onTap a _ _ j i tap]
  exact congrArg (List.map some) (List.cons.inj result).2

end Pipeline
