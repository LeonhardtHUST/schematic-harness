import DiagramProof
import Pipeline

namespace EdgeHistory
open HDL SV
open Pipeline (locate tap seeded signals readTap)
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- The contract has three bits, in external tag/changed/previous order.
-- It refers only to the enable input and the previously sampled flags.
def sample (flags : Q) (e : Event) : Q × Q :=
  let en := e.2.2 "en"
  let after :=
    if !e.2.1 then [false,false,false]
    else if e.1 == some true then
      [en,Bool.xor ((flags.get? 0).getD false) en,(flags.get? 1).getD false]
    else flags
  (after,after)

def project {α : Type} (xs : List α) (d : α) :=
  [(xs.get? 34).getD d,(xs.get? 35).getD d,(xs.get? 36).getD d]

private def present (xs : Names) := ((xs.get? 34).isSome &&
  (xs.get? 35).isSome && (xs.get? 36).isSome) = true

private theorem mapped (xs : Names) (f : String → Bool) (h : present xs) :
    project (xs.map f) false = (project xs "").map f := by
  unfold project
  rw [List.get?_map,List.get?_map,List.get?_map]
  unfold present at h
  cases a : xs.get? 34 <;> cases b : xs.get? 35 <;> cases c : xs.get? 36 <;>
    rw [a,b,c] at h <;> first | rfl | contradiction

-- Extract only direct taps and two-input XORs. Unsupported syntax fails.
private abbrev Expr := Pipeline.Bit ⊕ (Pipeline.Bit × Pipeline.Bit)

private def decode (rs : List Reg) : Term → Option Expr
  | .ref x => some (.inl (locate x rs))
  | .bin k (.ref x) (.ref y) =>
    if k = 7 then some (.inr (locate x rs,locate y rs)) else none
  | _ => none

private def drive (q : Q) (s : Values) : Expr → Bool
  | .inl x => x.read q s
  | .inr (x,y) => Bool.xor (x.read q s) (y.read q s)

private theorem sound (rs : List Reg) (s : Values) (q : Q) (t : Term) (x : Expr)
    (h : decode rs t = some x) : eval (seed s rs q) t = drive q s x := by
  cases t with
  | ref _ =>
    cases h
    rw [eval,← seeded]
    rfl
  | bin k a b =>
    cases a <;> cases b <;> first | contradiction | skip
    rename_i a b
    change (if k = 7 then some (.inr (locate a rs,locate b rs)) else none) = some x at h
    by_cases eq : k = 7
    · subst k
      rw [if_pos rfl] at h
      cases h
      rw [eval,eval,← seeded,eval,← seeded]
      rfl
    · rw [if_neg eq] at h; contradiction
  | _ => contradiction

private def flags : List Expr := [.inl (.input "en"),.inr (.state 34,.input "en"),.inl (.state 35)]

def Matches (m : Interface) (p : Program) :=
  m.1 = ("clk",true,"rst_n",false,true) ∧
  present (drivers m) ∧ present (observed m) ∧
  project (observed m) "" = ["tag","changed","previous"] ∧
  project (m.2.1.map (fun r => r.2.2)) false = [false,false,false] ∧
  (project (drivers m) "").map (fun n => decode m.2.1 (Scaled.expand p n)) = flags.map some ∧
  (project (observed m) "").map (fun n => tap m.2.1 (Scaled.expand p n)) = [some 34,some 35,some 36]

def view (x : Q × Q) := (project x.1 false,project x.2 false)

theorem one (m : Interface) (p : Program) (h : Matches m p) (q : Q) (e : Event) :
    view (step m p q e) = sample (project q false) e := by
  obtain ⟨ctl,ds,ys,_,clear,inputs,outputs⟩ := h
  have next := signals (seed e.2.2 m.2.1 q) p (f := decode m.2.1)
    (value := drive q e.2.2) (sound _ _ _) _ _ inputs
  have last := signals (seed e.2.2 m.2.1 (update m p q e)) p (f := tap m.2.1)
    (value := fun i => ((update m p q e).get? i).getD false)
    (fun t x r => readTap _ t x r _ _) _ [34,35,36] outputs
  unfold view step
  dsimp only
  rw [mapped _ _ ys,last]
  change (project (update m p q e) false,project (update m p q e) false) = _
  unfold update sample
  dsimp only
  rw [ctl]
  cases e.2.1 <;> cases e.1 == some true <;>
    first | exact congrArg (fun x => (x,x)) clear
          | exact congrArg (fun x => (x,x)) ((mapped _ _ ds).trans next)
          | rfl

theorem traces (m : Interface) (p : Program) (h : Matches m p) (q : Q) (es : List Event) :
    (Sequential.trace (step m p) q es).map view =
      Sequential.trace sample (project q false) es := by
  induction es generalizing q with
  | nil => rfl
  | cons e es ih =>
    have same := one m p h q e
    have state := congrArg Prod.fst same
    change project (step m p q e).1 false = _ at state
    rw [Sequential.trace,Sequential.trace,List.map,ih,state,same]

open DiagramProof

-- Bind the projection to the actual board, pin directions and bus order.
theorem pins :
    frozen = readDiagramFiles ∧ frozen.graph.2.1 = "edge_capture" ∧
    frozen.graph.1.2.1.length = 71 ∧
    frozen.graph.1.2.2.2.1 =
      [("clk",some false,none),("rst_n",some false,none),("en",some false,none),
       ("data",some false,some (2,35)),("q",some true,some (33,0)),
       ("tag",some true,none),("changed",some true,none),("previous",some true,none)].map group := by
  refine ⟨?_,?_,?_,?_⟩ <;> artifactEq

theorem wiring : Matches frozen.graph.1 frozen.order := by
  unfold Matches present
  refine ⟨?_,?_,?_,?_,?_,?_,?_⟩ <;> artifactEq

theorem correct :
    ∃ b, Diagram.extract frozen = some b ∧ ∀ q es,
      (Sequential.trace (Diagram.physical b) q es).map view =
      Sequential.trace sample (project q false) es :=
  ⟨Diagram.expected frozen.graph.1 frozen.order,schematic,fun q es =>
    (congrArg (List.map view) (Diagram.traces _ _ controls q es)).trans (traces _ _ wiring q es)⟩

-- Three edges eliminate all dependence on the initial state. A D-to-D
-- bypass of the change detector would give the wrong third flag.
theorem outputs (b : Diagram.Board) (h : Diagram.extract frozen = some b)
    (q : Q) (s t u : Values) :
    let es : List Event := [(some true,true,s),(some true,true,t),(some true,true,u)]
    (((Sequential.trace (Diagram.physical b) q es).map view).get? 2).map Prod.snd =
      some [u "en",Bool.xor (t "en") (u "en"),Bool.xor (s "en") (t "en")] := by
  obtain ⟨board,found,run⟩ := correct
  have eq := Option.some.inj (found.symm.trans h)
  cases eq
  dsimp only
  rw [run]
  rfl

-- Read the real U19 channel and its assigned driver. Keep channel extraction
-- failure separate from a driver that rejects the resulting wire.
private def previousPin (bypass : Bool) : Option (Option Net) := do
  let p ← frozen.sheet.2.2.find? (fun p => Diagram.chipName p == "U19")
  let pins ← Diagram.readPart p
  let r ← frozen.graph.1.2.1.get? 36
  let t ← frozen.order.lookup r.2.1
  let actual := pins.map fun pin => if bypass && pin.1 == "2" then ("2","D35") else pin
  let c ← Diagram.channel frozen.wires actual "clk" "rst_n" r "2" "5" "3" "4" "1"
  return Diagram.driver frozen.wires [c.2] hints.2.1.join (r.2.1,t)

theorem crossed :
    previousPin false = some (some ("_seq36",.ref "__reg_35")) ∧
    previousPin true = some none := by
  constructor <;> artifactEq

-- A bypass would copy the current detector output into the delay stage.
-- The sequence 0,0,1 distinguishes it even with unknown initial state.
theorem rejectsBypass (b : Diagram.Board) (h : Diagram.extract frozen = some b) (q : Q) :
    let es : List Event :=
      [(some true,true,fun _ => false),(some true,true,fun _ => false),(some true,true,fun _ => true)]
    (((Sequential.trace (Diagram.physical b) q es).map view).get? 2).map Prod.snd ≠
      some [true,true,true] := by
  dsimp only
  rw [outputs _ h]
  intro bad
  cases bad

#print axioms one
#print axioms traces
#print axioms pins
#print axioms wiring
#print axioms correct
#print axioms outputs
#print axioms crossed
#print axioms rejectsBypass
end EdgeHistory
