import Pipeline

namespace PipelineLanes
open HDL Pipeline
open SV hiding Bit

-- A lane reads its ordinary input, or switches to another input on a
-- top-level data bit. The same choice is applied at each of the four stages.
abbrev Lane (α : Type) := α × Option (α × α)
abbrev Plan := Request × List (Lane Nat)
abbrev Driver := (Bit → Bool) → Bool

def valid (p : Plan) : Bool :=
  let w := p.1.2
  p.1.1 == "tower" && 0 < w && p.2.length == w && p.2.all fun (i,alt) =>
    i < w && match alt with
    | none => true
    | some (k,j) => k < w && j < w

private def port (i : Nat) := Bit.input ("data_" ++ toString i)

-- d[0:W-1] is ordered oppositely to data[W-1:0]. A selector is named by
-- the external bit number, even when the stage reads a predecessor's Q.
def routes (p : Plan) : List (Lane Bit × Nat) :=
  let w := p.1.2
  (List.range 4).bind fun k =>
    let fromLane := fun i => if k = 0 then port (w-1-i) else Bit.state ((k-1)*w+i)
    p.2.enum.map fun (i,x,alt) =>
      ((fromLane x,alt.map fun (sel,y) => (port sel,fromLane y)), k*w+i)

def drive (choose : Bool → Bool → Bool → Bool) (r : Lane Bit × Nat) : Driver :=
  fun read =>
    let x := read r.1.1
    let d := match r.1.2 with
      | none => x
      | some (sel,y) => choose (read sel) (read y) x
    Bool.xor d (read (.state r.2))

def sample (p : Plan) (q : Q) (e : Event) : Q × Q :=
  let next :=
    if !e.2.1 then (routes p).map (fun _ => false)
    else if e.1 == some true then
      (routes p).map (fun r => drive (fun s y n => if s then y else n) r (Bit.read q e.2.2))
    else q
  (next,(tower p.1.2).taps.map (fun i => (next.get? i).getD false))

-- Compare the expanded equations on symbolic leaves. Specialize them to
-- the real inputs and old state only after the kernel checks the wiring.
def equation (rs : List Reg) (t : Term) : Driver :=
  fun read => eval (fun x => read (locate x rs)) t

private theorem evaluate (rs : List Reg) (q : Q) (s : Values) (t : Term) :
    eval (seed s rs q) t = equation rs t (Bit.read q s) := by
  unfold equation
  induction t with
  | ref x => exact (seeded rs x s q).symm
  | bit => rfl
  | inv _ ih => rw [eval,eval,ih]
  | bin _ _ _ ih jh => rw [eval,eval,ih,jh]
  | mux _ _ _ ih jh kh => rw [eval,eval,ih,jh,kh]

def gates (s y n : Bool) := (s && y) || (!s && n)

private theorem selected (xs : List (Lane Bit × Nat)) (read : Bit → Bool) :
    (xs.map (drive gates)).map (fun f => f read) =
    xs.map (fun r => drive (fun s y n => if s then y else n) r read) := by
  induction xs with
  | nil => rfl
  | cons r rs ih =>
    rw [List.map,List.map,List.map,ih]
    apply congrArg (fun x => x :: _)
    unfold drive
    cases r.1.2 with
    | none => rfl
    | some t =>
      dsimp only
      cases read t.1 <;> cases read t.2 <;> rfl

def Matches (a : Plan) (m : Interface) (p : Program) :=
  m.1 = ("clk",true,"rst_n",false,true) ∧
  m.2.1.map (fun r => r.2.2) = (routes a).map (fun _ => false) ∧
  (drivers m).map (fun n => some (equation m.2.1 (Scaled.expand p n))) =
    ((routes a).map (drive gates)).map some ∧
  (observed m).map (fun n => tap m.2.1 (Scaled.expand p n)) = (tower a.1.2).taps.map some

theorem one (a : Plan) (m : Interface) (p : Program) (h : Matches a m p)
    (q : Q) (e : Event) : step m p q e = sample a q e := by
  obtain ⟨ctl,clear,d,ys⟩ := h
  have next := signals (seed e.2.2 m.2.1 q) p
    (f := fun t => some (equation m.2.1 t))
    (value := fun f => f (Bit.read q e.2.2))
    (fun t x r => by cases r; exact evaluate _ _ _ _) _ _ d
  have last := signals (seed e.2.2 m.2.1 (update m p q e)) p
    (f := tap m.2.1)
    (value := fun i => ((update m p q e).get? i).getD false)
    (fun t x r => readTap _ t _ r _ _) _ _ ys
  unfold step
  dsimp only
  rw [last]
  unfold update sample
  dsimp only
  rw [ctl,clear,next,selected]
  cases e.2.1 <;> cases e.1 == some true <;> rfl

theorem traces (a : Plan) (m : Interface) (p : Program) (h : Matches a m p)
    (q : Q) (es : List Event) :
    Sequential.trace (step m p) q es = Sequential.trace (sample a) q es :=
  Sequential.traceEq _ _ (one _ _ _ h) _ _

end PipelineLanes
