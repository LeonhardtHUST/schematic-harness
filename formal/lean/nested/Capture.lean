import Pipeline

namespace Capture
open HDL SV Pipeline

-- In both variants the visible outputs precede the hidden data bank.
-- Position w holds the sampled enable. The extended interface adds its
-- change detector and the preceding value of that detector.
structure Layout where
  width : Nat
  history : Bool

def Layout.last (f : Layout) := if f.history then f.width + 2 else f.width
def Layout.moduleName (f : Layout) := if f.history then "edge_capture" else "capture"

private theorem inRange (f : Layout) : f.width ≤ f.last := by
  unfold Layout.last
  cases f.history <;> first | exact Nat.le_refl _ | exact Nat.le_add_right _ 2

private inductive Driver where
  | gated (x : Pipeline.Bit) (hold : Nat)
  | read (x : Pipeline.Bit)
  | diff (x y : Pipeline.Bit)

private def drive (q : Q) (s : Values) : Driver → Bool
  | .gated x i => if s "en" then x.read q s else (q.get? i).getD false
  | .read x => x.read q s
  | .diff x y => Bool.xor (x.read q s) (y.read q s)

private def lane (f : Layout) (i : Nat) : Driver :=
  if i < f.width then .gated (.state (f.last+1+i)) i
  else if i = f.width then .read (.input "en")
  else if f.last < i then .gated (.input ("data_" ++ toString (2 + (i-(f.last+1))))) i
  else if i = f.width+1 then .diff (.state f.width) (.input "en")
  else .read (.state (f.width+1))

private def slots (f : Layout) := List.range (f.last+1+f.width)
private def ports (f : Layout) := List.range (f.last+1)
private def controls (f : Layout) := (slots f).map (lane f)
private def initial (f : Layout) := (slots f).map (fun i => decide (f.last < i))

def sample (f : Layout) (q : Q) (e : Event) : Q × Q :=
  let next :=
    if !e.2.1 then initial f
    else if e.1 == some true then (controls f).map (drive q e.2.2)
    else q
  (next,(ports f).map (fun i => (next.get? i).getD false))

def InterfaceOK (f : Layout) (m : Machine) : Prop :=
  decide (0 < f.width) = true ∧ m.2.1 = f.moduleName ∧
  m.1.2.2.1 = [("W",f.width),("HI",f.width+1)] ∧
  m.1.2.2.2.1 =
    ([("clk",some false,none),("rst_n",some false,none),("en",some false,none),
      ("data",some false,some (2,f.width+1)),("q",some true,some (f.width-1,0)),
      ("tag",some true,none)] ++
      (if f.history then [("changed",some true,none),("previous",some true,none)] else [])).map group

private def enable (rs : List Reg) (x : String) : Bool :=
  match locate x rs with
  | .input name => name == "en"
  | _ => false

private theorem enabled (rs : List Reg) (x : String) (q : Q) (s : Values)
    (ok : enable rs x = true) : seed s rs q x = s "en" := by
  rw [← seeded]
  unfold enable at ok
  cases h : locate x rs with
  | state _ => rw [h] at ok; contradiction
  | input y =>
    rw [h] at ok
    have e := eq_of_beq (show (y == "en") = true from ok)
    rw [e]; rfl

-- Recognize the complete enable mux and the two forms of flag drivers.
private def decode (rs : List Reg) : Term → Option Driver
  | .ref x => some (.read (locate x rs))
  | .bin k (.ref x) (.ref y) =>
    if k = 7 then some (.diff (locate x rs) (locate y rs)) else none
  | .bin a (.bin b (.ref x) (.ref y)) (.bin c (.inv (.ref z)) hold) =>
    if a = 5 ∧ b = 3 ∧ c = 3 ∧ (enable rs x && enable rs z) = true then
      (tap rs hold).map (fun i => .gated (locate y rs) i)
    else none
  | _ => none

private theorem decoded (rs : List Reg) (t : Term) (d : Driver)
    (ok : decode rs t = some d) (q : Q) (s : Values) :
    eval (seed s rs q) t = drive q s d := by
  unfold decode at ok
  split at ok
  · rename_i x
    cases ok
    rw [eval,← seeded]
    rfl
  · rename_i k x y
    by_cases op : k = 7
    · subst k
      rw [if_pos rfl] at ok
      cases ok
      rw [eval,eval,← seeded,eval,← seeded]
      rfl
    · rw [if_neg op] at ok; contradiction
  · rename_i a b x y c z hold
    by_cases gate : a = 5 ∧ b = 3 ∧ c = 3 ∧ (enable rs x && enable rs z) = true
    · rw [if_pos gate] at ok
      obtain ⟨rfl,rfl,rfl,bothEn⟩ := gate
      cases h : tap rs hold with
      | none => rw [h] at ok; contradiction
      | some i =>
        rw [h] at ok
        cases ok
        have en := HDL.both bothEn
        rw [eval,eval,eval,enabled _ _ _ _ en.1,eval,← seeded _ y,eval,eval,eval,
            enabled _ _ _ _ en.2,readTap _ hold _ h,drive]
        change _ = if s "en" then (locate y rs).read q s else (q.get? i).getD false
        cases s "en" <;> cases (locate y rs).read q s <;> rfl
    · rw [if_neg gate] at ok; contradiction
  · contradiction

def Matches (f : Layout) (m : Interface) (p : Program) :=
  m.1 = ("clk",true,"rst_n",false,true) ∧
  m.2.1.map (fun r => r.2.2) = initial f ∧
  (drivers m).map (fun n => decode m.2.1 (Scaled.expand p n)) = (controls f).map some ∧
  (observed m).map (fun n => tap m.2.1 (Scaled.expand p n)) = (ports f).map some

theorem one (f : Layout) (m : Interface) (p : Program) (h : Matches f m p)
    (q : Q) (e : Event) : step m p q e = sample f q e := by
  obtain ⟨ctl,clear,d,ys⟩ := h
  have next := signals (seed e.2.2 m.2.1 q) p (f := decode m.2.1)
    (value := drive q e.2.2) (fun t x r => decoded _ t x r _ _) _ _ d
  have last := signals (seed e.2.2 m.2.1 (update m p q e)) p (f := tap m.2.1)
    (value := fun i => ((update m p q e).get? i).getD false)
    (fun t x r => readTap _ t x r _ _) _ _ ys
  unfold step
  dsimp only
  rw [last]
  unfold update sample
  dsimp only
  rw [ctl,clear,next]
  cases e.2.1 <;> cases e.1 == some true <;> rfl

theorem traces (f : Layout) (m : Interface) (p : Program) (h : Matches f m p)
    (q : Q) (es : List Event) :
    Sequential.trace (step m p) q es = Sequential.trace (sample f) q es :=
  Sequential.traceEq _ _ (one _ _ _ h) _ _

private theorem tailAt (n i : Nat) (xs : List Nat) :
    (List.range.loop n xs).get? (n+i) = xs.get? i := by
  induction n generalizing xs i with
  | zero => rw [Nat.zero_add]; rfl
  | succ n ih =>
    rw [List.range.loop,Nat.succ_add]
    exact ih (i+1) (n :: xs)

private theorem offset (n i : Nat) (xs : List Nat) (lt : i < n) :
    (List.range.loop n xs).get? i = some i := by
  induction n generalizing xs with
  | zero => exact False.elim (Nat.not_lt_zero i lt)
  | succ n ih =>
    rw [List.range.loop]
    by_cases below : i < n
    · exact ih _ below
    · have eq := Nat.eq_of_lt_succ_of_not_lt lt below
      subst i
      exact tailAt n 0 (n :: xs)

private theorem first (n i : Nat) (h : i < n) : (List.range n).get? i = some i :=
  offset n i [] h

private theorem shift (n i : Nat) : n+i-n = i := by
  induction n with
  | zero => rw [Nat.zero_add]; rfl
  | succ n ih => rw [Nat.succ_add,Nat.succ_sub_succ_eq_sub]; exact ih

private def bit (q : Q) (i : Nat) := (q.get? i).getD false
private def rise (s : Values) : Event := (some true,true,s)

private theorem clocked (f : Layout) (i : Nat) (q : Q) (s : Values) (h : i < f.last+1+f.width) :
    bit (sample f q (rise s)).1 i = drive q s (lane f i) := by
  change bit ((controls f).map (drive q s)) i = _
  unfold bit controls slots
  rw [List.get?_map,List.get?_map,first _ _ h]
  rfl

private theorem reset (f : Layout) (i : Nat) (q : Q) (e : Event) (h : i < f.last+1+f.width)
    (clear : e.2.1 = false) :
    bit (sample f q e).1 i = decide (f.last < i) := by
  unfold sample
  rw [clear]
  change bit (initial f) i = _
  unfold bit initial slots
  rw [List.get?_map,first _ _ h]
  rfl

private theorem output (f : Layout) (i : Nat) (q : Q) (e : Event) (h : i ≤ f.last) :
    (sample f q e).2.get? i = some (bit (sample f q e).1 i) := by
  change ((List.range (f.last+1)).map (bit (sample f q e).1)).get? i = _
  rw [List.get?_map,first _ _ (Nat.lt_succ_of_le h)]
  rfl

private theorem stage (f : Layout) (i : Nat) (q : Q) (s : Values) (h : i < f.width) :
    bit (sample f q (rise s)).1 (f.last+1+i) =
      if s "en" then s ("data_" ++ toString (2+i)) else bit q (f.last+1+i) := by
  have gt := Nat.lt_add_right i (Nat.lt_succ_self f.last)
  have above := Nat.lt_of_le_of_lt (inRange f) gt
  rw [clocked _ _ _ _ (Nat.add_lt_add_left h (f.last+1)),lane,
      if_neg (Nat.not_lt_of_ge (Nat.le_of_lt above)),if_neg (Nat.ne_of_gt above),if_pos gt,shift]
  rfl

private theorem transfer (f : Layout) (i : Nat) (q : Q) (s : Values) (h : i < f.width) (en : s "en" = true) :
    (sample f q (rise s)).2.get? i = some (bit q (f.last+1+i)) := by
  have le := Nat.le_trans (Nat.le_of_lt h) (inRange f)
  rw [output _ _ _ _ le,clocked _ _ _ _ (Nat.lt_add_right f.width (Nat.lt_succ_of_le le)),
      lane,if_pos h,drive,en]
  rfl

-- Pauses may include falling edges, samples between edges and disabled
-- rising edges. A reset is a new starting event, never a pause.
def pause (e : Event) := e.2.1 = true ∧ (e.1 = some true → e.2.2 "en" = false)
def pauses : List Event → Prop
  | [] => True
  | e :: es => pause e ∧ pauses es

def primed (e : Event) := e.2.1 = false ∨ (e.1 = some true ∧ e.2.2 "en" = true)

private theorem saved (f : Layout) (i : Nat) (q : Q) (e : Event) (h : i < f.width) (p : primed e) :
    bit (sample f q e).1 (f.last+1+i) =
      if e.2.1 then e.2.2 ("data_" ++ toString (2+i)) else true := by
  obtain ⟨edge,r,s⟩ := e
  cases r with
  | false =>
    rw [reset _ _ q (edge,false,s) (Nat.add_lt_add_left h (f.last+1)) rfl,
        decide_eq_true (Nat.lt_add_right i (Nat.lt_succ_self f.last))]
    rfl
  | true =>
    cases p with
    | inl low => contradiction
    | inr en =>
      obtain ⟨e,enabled⟩ := en
      change edge = some true at e
      subst edge
      exact (stage _ _ _ _ h).trans (if_pos enabled)

private theorem held (f : Layout) (i : Nat) (q : Q) (e : Event) (h : i < f.width) (p : pause e) :
    bit (sample f q e).1 (f.last+1+i) = bit q (f.last+1+i) := by
  obtain ⟨edge,r,s⟩ := e
  obtain ⟨level,disabled⟩ := p
  change r = true at level
  subst r
  cases edge with
  | none => rfl
  | some rising =>
    cases rising with
    | false => rfl
    | true =>
      have low : s "en" = false := disabled rfl
      exact (stage f i q s h).trans (if_neg (show s "en" ≠ true by rw [low]; decide))

def pin (xs : List (Q × Q)) (t i : Nat) := (xs.get? t).bind (fun x => x.2.get? i)

private theorem afterPauses (f : Layout) (i : Nat) (q : Q) (es : List Event) (s : Values)
    (h : i < f.width) (p : pauses es) (en : s "en" = true) :
    pin (Sequential.trace (sample f) q (es ++ [rise s])) es.length i =
      some (bit q (f.last+1+i)) := by
  induction es generalizing q with
  | nil => exact transfer f i q s h en
  | cons e es ih =>
    exact (ih (sample f q e).1 p.2).trans (congrArg some (held _ _ _ _ h p.1))

private theorem tag (f : Layout) (q : Q) (s : Values) :
    bit (sample f q (rise s)).1 f.width = s "en" := by
  rw [clocked _ _ _ _ (Nat.lt_add_right f.width (Nat.lt_succ_of_le (inRange f))),
      lane,if_neg (Nat.lt_irrefl f.width),if_pos rfl]
  rfl

private theorem detector (f : Layout) (h : f.history = true) (q : Q) (s : Values) :
    bit (sample f q (rise s)).1 (f.width+1) = Bool.xor (bit q f.width) (s "en") := by
  have le : f.width+1 ≤ f.last := by rw [Layout.last,h,if_pos rfl]; exact Nat.le_succ _
  have lt := Nat.lt_succ_self f.width
  rw [clocked _ _ _ _ (Nat.lt_add_right f.width (Nat.lt_succ_of_le le)),lane,
      if_neg (Nat.not_lt_of_ge (Nat.le_of_lt lt)),if_neg (Nat.ne_of_gt lt),
      if_neg (Nat.not_lt_of_ge le),if_pos rfl]
  rfl

private theorem previous (f : Layout) (h : f.history = true) (q : Q) (s : Values) :
    bit (sample f q (rise s)).1 (f.width+2) = bit q (f.width+1) := by
  have le : f.width+2 ≤ f.last := by rw [Layout.last,h,if_pos rfl]; exact Nat.le_refl _
  have lt := Nat.lt_succ_of_lt (Nat.lt_succ_self f.width)
  rw [clocked _ _ _ _ (Nat.lt_add_right f.width (Nat.lt_succ_of_le le)),lane,
      if_neg (Nat.not_lt_of_ge (Nat.le_of_lt lt)),if_neg (Nat.ne_of_gt lt),
      if_neg (Nat.not_lt_of_ge le),if_neg (Nat.ne_of_gt (Nat.lt_succ_self (f.width+1)))]
  rfl

-- Every requirement uses only a requested port, input values and observations.
-- The two history outputs after three edges are independent of the initial Q.
def responds (f : Layout) (history : Q → List Event → List (Q × Q) → Prop) :=
  (∀ q e xs, e.2.1 = false → history q [e] xs →
    ∀ i, i ≤ f.last → pin xs 0 i = some false) ∧
  (∀ q s xs, history q [rise s] xs → pin xs 0 f.width = some (s "en")) ∧
  (∀ q first es s xs, primed first → pauses es → s "en" = true →
    history q (first :: es ++ [rise s]) xs →
    ∀ i, i < f.width → pin xs (es.length+1) i =
      some (if first.2.1 then first.2.2 ("data_" ++ toString (2+i)) else true)) ∧
  (f.history = true → ∀ q s t u xs, history q [rise s,rise t,rise u] xs →
    pin xs 2 (f.width+1) = some (Bool.xor (t "en") (u "en")) ∧
    pin xs 2 (f.width+2) = some (Bool.xor (s "en") (t "en")))

theorem response (f : Layout) (history : Q → List Event → List (Q × Q) → Prop)
    (tr : ∀ q es xs, history q es xs → xs = Sequential.trace (sample f) q es) :
    responds f history := by
  refine ⟨?_,?_,?_,?_⟩
  · intro q e xs low run i le
    rw [tr _ _ _ run]
    change (sample f q e).2.get? i = _
    rw [output _ _ _ _ le,reset _ _ _ _ (Nat.lt_add_right f.width (Nat.lt_succ_of_le le)) low,
        decide_eq_false (Nat.not_lt_of_ge le)]
  · intro q s xs run
    rw [tr _ _ _ run]
    change (sample f q (rise s)).2.get? f.width = _
    rw [output _ _ _ _ (inRange f),tag]
  · intro q first es s xs start quiet en run i lt
    rw [tr _ _ _ run]
    exact (afterPauses f i (sample f q first).1 es s lt quiet en).trans
      (congrArg some (saved _ _ _ _ lt start))
  · intro h q s t u xs run
    rw [tr _ _ _ run]
    have le : f.width+2 ≤ f.last := by rw [Layout.last,h,if_pos rfl]; exact Nat.le_refl _
    let a := (sample f q (rise s)).1
    let b := (sample f a (rise t)).1
    constructor
    · change (sample f b (rise u)).2.get? (f.width+1) = _
      rw [output _ _ _ _ (Nat.le_trans (Nat.le_succ _) le),detector _ h]
      simp only [b]
      rw [tag]
    · change (sample f b (rise u)).2.get? (f.width+2) = _
      rw [output _ _ _ _ le,previous _ h]
      simp only [b,a]
      rw [detector _ h,tag]

-- Offset i in the output vector is q[W-1-i], paired with data[2+i].
-- The flags at offsets W through last have no data dependency at all.
private def control (e : Event) := (e.1,e.2.1,e.2.2 "en")
private def inputAt (i : Nat) (e : Event) := e.2.2 ("data_" ++ toString (2+i))

def isolated (f : Layout) (history : Q → List Event → List (Q × Q) → Prop) : Prop :=
  ∀ q es ds xs ys, es.map control = ds.map control → history q es xs → history q ds ys →
    ∀ i, i ≤ f.last → (i < f.width → es.map (inputAt i) = ds.map (inputAt i)) →
    xs.map (fun v => v.2.get? i) = ys.map (fun v => v.2.get? i)

private def paired (f : Layout) (i : Nat) (q r : Q) :=
  (i < f.width → bit q i = bit r i ∧ bit q (f.last+1+i) = bit r (f.last+1+i)) ∧
  ∀ j, f.width ≤ j → j ≤ f.last → bit q j = bit r j

private theorem same (f : Layout) (i : Nat) (q : Q) : paired f i q q :=
  ⟨fun _ => ⟨rfl,rfl⟩,fun _ _ _ => rfl⟩

private theorem pairedRise (f : Layout) (i : Nat) (q r : Q) (s t : Values)
    (old : paired f i q r) (en : s "en" = t "en")
    (data : i < f.width → s ("data_" ++ toString (2+i)) = t ("data_" ++ toString (2+i))) :
    paired f i (sample f q (rise s)).1 (sample f r (rise t)).1 := by
  constructor
  · intro h
    have le := Nat.le_trans (Nat.le_of_lt h) (inRange f)
    have lt := Nat.lt_add_right f.width (Nat.lt_succ_of_le le)
    obtain ⟨visible,stored⟩ := old.1 h
    constructor
    · rw [clocked _ _ _ _ lt,clocked _ _ _ _ lt,lane,if_pos h]
      change (if s "en" then bit q (f.last+1+i) else bit q i) =
        (if t "en" then bit r (f.last+1+i) else bit r i)
      rw [en,visible,stored]
    · rw [stage _ _ _ _ h,stage _ _ _ _ h,en,data h,stored]
  · intro j lo hi
    have lt := Nat.lt_add_right f.width (Nat.lt_succ_of_le hi)
    rw [clocked _ _ _ _ lt,clocked _ _ _ _ lt,lane,if_neg (Nat.not_lt_of_ge lo)]
    by_cases atTag : j = f.width
    · rw [if_pos atTag]; exact en
    rw [if_neg atTag,if_neg (Nat.not_lt_of_ge hi)]
    by_cases atChange : j = f.width+1
    · rw [if_pos atChange]
      change Bool.xor (bit q f.width) (s "en") = Bool.xor (bit r f.width) (t "en")
      rw [old.2 _ (Nat.le_refl _) (inRange f),en]
    rw [if_neg atChange]
    exact old.2 _ (Nat.le_succ _) (Nat.le_trans (Nat.lt_of_le_of_ne lo (Ne.symm atTag)) hi)

private theorem advance (f : Layout) (i : Nat) (q r : Q) (e d : Event)
    (old : paired f i q r) (ctl : control e = control d)
    (data : i < f.width → inputAt i e = inputAt i d) :
    paired f i (sample f q e).1 (sample f r d).1 := by
  obtain ⟨clk,rst,s⟩ := e
  obtain ⟨clk',rst',t⟩ := d
  obtain ⟨rfl,rest⟩ := Prod.mk.inj ctl
  obtain ⟨rfl,en⟩ := Prod.mk.inj rest
  cases rst with
  | false => exact same _ _ _
  | true =>
    cases clk with
    | none => exact old
    | some edge =>
      cases edge with
      | false => exact old
      | true => exact pairedRise f i q r s t old en data

private theorem follow (f : Layout) (i : Nat) (h : i ≤ f.last) (q r : Q) (es ds : List Event)
    (old : paired f i q r) (ctl : es.map control = ds.map control)
    (data : i < f.width → es.map (inputAt i) = ds.map (inputAt i)) :
    (Sequential.trace (sample f) q es).map (fun v => v.2.get? i) =
      (Sequential.trace (sample f) r ds).map (fun v => v.2.get? i) := by
  induction es generalizing ds q r with
  | nil => cases ds <;> first | rfl | contradiction
  | cons e es ih =>
    cases ds with
    | nil => contradiction
    | cons d ds =>
      obtain ⟨head,tail⟩ := List.cons.inj ctl
      have next := advance f i q r e d old head (fun lt => (List.cons.inj (data lt)).1)
      have eq : bit (sample f q e).1 i = bit (sample f r d).1 i := by
        by_cases lt : i < f.width
        · exact (next.1 lt).1
        · exact next.2 i (Nat.le_of_not_lt lt) h
      rw [Sequential.trace,Sequential.trace,List.map,List.map,output _ _ _ _ h,output _ _ _ _ h,eq]
      exact congrArg (List.cons _) (ih _ _ ds next tail (fun lt => (List.cons.inj (data lt)).2))

theorem independent (f : Layout) (history : Q → List Event → List (Q × Q) → Prop)
    (tr : ∀ q es xs, history q es xs → xs = Sequential.trace (sample f) q es) :
    isolated f history := by
  intro q es ds xs ys ctl left right i h data
  rw [tr _ _ _ left,tr _ _ _ right]
  exact follow _ _ h _ _ _ _ (same f i q) ctl data

-- Two documented defects keep the same interface and data lanes: a reset
-- that clears the hidden data bank, and an early change tap that drives
-- the history bit from the current tag instead of the stored change flag.
structure Fault where
  width : Nat
  history : Bool
  lowReset : Bool
  earlyTap : Bool

def Fault.last (f : Fault) : Nat := if f.history then f.width + 2 else f.width

def faultInitial (f : Fault) : Q :=
  if f.lowReset then List.replicate (f.last+1+f.width) false
  else (List.range (f.last+1+f.width)).map (fun i => decide (f.last < i))

def faultLane (f : Fault) (i : Nat) : Driver :=
  if i < f.width then .gated (.state (f.last+1+i)) i
  else if i = f.width then .read (.input "en")
  else if f.last < i then .gated (.input ("data_" ++ toString (2 + (i-(f.last+1))))) i
  else if i = f.width+1 then .diff (.state f.width) (.input "en")
  else if f.earlyTap then .diff (.state f.width) (.input "en")
  else .read (.state (f.width+1))

def faultControls (f : Fault) :=
  (List.range (f.last+1+f.width)).map (faultLane f)

def faultSample (f : Fault) (q : Q) (e : Event) : Q × Q :=
  let next :=
    if !e.2.1 then faultInitial f
    else if e.1 == some true then (faultControls f).map (drive q e.2.2)
    else q
  (next,(List.range (f.last+1)).map (fun i => (next.get? i).getD false))

def FaultMatches (f : Fault) (m : Interface) (p : Program) : Prop :=
  m.1 = ("clk",true,"rst_n",false,true) ∧
  m.2.1.map (fun r => r.2.2) = faultInitial f ∧
  (drivers m).map (fun n => decode m.2.1 (Scaled.expand p n)) = (faultControls f).map some ∧
  (observed m).map (fun n => tap m.2.1 (Scaled.expand p n)) = (List.range (f.last+1)).map some

theorem faultOne (f : Fault) (m : Interface) (p : Program) (h : FaultMatches f m p)
    (q : Q) (e : Event) : step m p q e = faultSample f q e := by
  obtain ⟨ctl,clear,d,ys⟩ := h
  have next := signals (seed e.2.2 m.2.1 q) p (f := decode m.2.1)
    (value := drive q e.2.2) (fun t x r => decoded _ t x r _ _) _ _ d
  have last := signals (seed e.2.2 m.2.1 (update m p q e)) p (f := tap m.2.1)
    (value := fun i => ((update m p q e).get? i).getD false)
    (fun t x r => readTap _ t x r _ _) _ _ ys
  unfold step
  dsimp only
  rw [last]
  unfold update faultSample
  dsimp only
  rw [ctl,clear,next]
  cases e.2.1 <;> cases e.1 == some true <;> rfl

theorem faultTraces (f : Fault) (m : Interface) (p : Program) (h : FaultMatches f m p)
    (q : Q) (es : List Event) :
    Sequential.trace (step m p) q es = Sequential.trace (faultSample f) q es :=
  Sequential.traceEq _ _ (faultOne _ _ _ h) _ _

end Capture
