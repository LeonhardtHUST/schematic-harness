import Sequential
import VerifyLowering

open Lean Lowering Sequential

namespace Lanes

-- First and second components are in MSB-first order. Their *indices*
-- deliberately differ on d[4:5], a[2:1], b[6:7] and mix[9:8].
abbrev Word := Bool × Bool
abbrev Q := Word × Word
abbrev Event := Option Bool × Bool × Word
abbrev Design := List (Gate Nat) × Q × List Nat × List Nat
abbrev Files := (String × String × String × String) × Design × Design

def bus (name direction : String) (indices : List Nat) : Json :=
  let bit := fun n => Json.mkObj [("index", toJson n), ("name", .str (name ++ "_" ++ toString n))]
  let pins := if indices.isEmpty then
    [Json.mkObj [("index", .null), ("name", .str name)]]
    else indices.map bit
  Json.mkObj [("name", .str name), ("direction", .str direction),
    ("left", toJson indices.head?), ("right", toJson indices.getLast?),
    ("width", toJson pins.length), ("bits", toJson pins)]

def decode (s : String) : Except String Design := do
  let ir ← Json.parse s
  let ports := [bus "clk" "input" [], bus "rst_n" "input" [], bus "en" "input" [],
    bus "d" "input" [4,5], bus "first" "output" [2,1], bus "last" "output" [6,7],
    bus "mix" "output" [9,8]]
  let regs := [bus "a" "state" [2,1], bus "b" "state" [6,7]]
  unless (← ir.getObjVal? "ir_version") == .str "sequential-vector/1.0" &&
    (← ir.getObjVal? "ports") == toJson ports &&
    (← ir.getObjVal? "state") == toJson regs do throw "bit order mismatch"
  let core ← ir.getObjVal? "core"
  let logic ← core.getObjVal? "logic"
  let names := ["clk","rst_n","en","d_4","d_5","first_2","first_1","last_6","last_7","mix_9","mix_8"]
  unless (← core.getObjVal? "ir_version") == .str "sequential-ir/1.0" &&
    (← core.getObjVal? "portOrder") == toJson names &&
    (← logic.getObjVal? "module") == .str "pipe2" &&
    (← core.getObjVal? "clock") == Json.mkObj [("name", .str "clk"),("edge", .str "posedge")] &&
    (← core.getObjVal? "reset") == Json.mkObj [("name", .str "rst_n"),("active", toJson 0),
      ("kind", .str "async")] do throw "control or port order mismatch"
  let entries ← (← core.getObjVal? "registers").getArr?
  unless (← Check.namesOf entries "name") == ["a_2","a_1","b_6","b_7"] do throw "state order mismatch"
  let ds ← Check.namesOf entries "next"
  let graph ← Check.decodeSource logic
  unless graph.inputs == ["b_7","b_6","a_1","a_2","d_5","d_4","en"] &&
    graph.outputs == ds.reverse ++ ["mix_8","mix_9","last_7","last_6","first_1","first_2"]
    do throw "wrong interface"
  let bit := fun (r : Json) => do
    let n ← (← r.getObjVal? "reset").getNat?
    unless n < 2 do throw "expected reset bit"
    return n == 1
  let [u,v,w,x] ← entries.toList.mapM bit | throw "expected four state bits"
  let roots := graph.roots.reverse
  return (graph.code, ((u,v),(w,x)), roots.drop 6, roots.take 6)

elab "readLanes" : term => do
  let input ← IO.FS.readFile "lanes.sv"
  let output ← IO.FS.readFile "emitted.sv"
  let first ← IO.FS.readFile "sequential.json"
  let last ← IO.FS.readFile "readback.json"
  match decode first, decode last with
  | .ok a, .ok b => return toExpr ((input,output,first,last),a,b)
  | .error e, _ | _, .error e => throwError "lanes: {e}"

def frozen : Files := readLanes
def src := frozen.2.1
def dst := frozen.2.2

def machine (d : Design) : Machine Q Event where
  seed q i := fun j => match j with
    | 0 => q.2.2
    | 1 => q.2.1
    | 2 => q.1.2
    | 3 => q.1.1
    | 4 => i.2.2.2
    | 5 => i.2.2.1
    | 6 => i.2.1
    | _ => false
  resetting i := !(i.1.getD false)
  reset := d.2.1
  unpack xs := ((xs.getD 0 false, xs.getD 1 false), (xs.getD 2 false, xs.getD 3 false))
  drivers := d.2.2.1
  outputs := d.2.2.2

def impl (d : Design) := sample (machine d) (run d.1)

def observe (x : Bool → Bool → Bool) (s : Q) :=
  (s, [s.1.1,s.1.2,s.2.1,s.2.2,x s.1.1 s.2.1,x s.1.2 s.2.2])

-- A lane projection at any width commutes with every finite execution.
-- pick need not have a particular index direction or even a numeric index.
def pipe {W O : Type} (reset : W × W) (outputs : W × W → O)
    (q : W × W) (i : Option Bool × Bool × W) : (W × W) × O :=
  let next := match i.1 with
    | some true => if i.2.1 then (i.2.2, q.1) else q
    | _ => reset
  (next,outputs next)

def projectQ (pick : W → Bool) (q : W × W) := (pick q.1,pick q.2)
def projectI (pick : W → Bool) (i : Option Bool × Bool × W) := (i.1,i.2.1,pick i.2.2)

theorem lane {W O : Type} (pick : W → Bool) (reset : W × W) (outputs : W × W → O)
    (q : W × W) (events : List (Option Bool × Bool × W)) :
    (trace (pipe reset outputs) q events).map (fun row => projectQ pick row.1) =
    (trace (pipe (projectQ pick reset) id) (projectQ pick q)
      (events.map (projectI pick))).map Prod.fst := by
  induction events generalizing q with
  | nil => rfl
  | cons event more ih =>
    let next := (pipe reset outputs q event).1
    have h : (pipe (projectQ pick reset) id (projectQ pick q) (projectI pick event)).1 =
        projectQ pick next := by
      obtain ⟨r,en,d⟩ := event
      cases r with
      | none => rfl
      | some level => cases level <;> cases en <;> rfl
    rw [List.map_cons]
    unfold Sequential.trace
    rw [List.map_cons, List.map_cons, h]
    exact congrArg (List.cons (projectQ pick next)) (ih next)

def spec : Q → Event → Q × List Bool :=
  pipe ((false,true),(true,false)) (fun q => (observe Bool.xor q).2)

def mux (en a b : Bool) := (en && a) || (!en && b)
def loweredMix (a b : Bool) := nand (nand a (nand a b)) (nand b (nand a b))

def circuit (mix : Bool → Bool → Bool) (q : Q) (i : Event) :=
  let lane := mux i.2.1
  let next := if !(i.1.getD false) then ((false,true),(true,false)) else
    ((lane i.2.2.1 q.1.1,lane i.2.2.2 q.1.2),(lane q.1.1 q.2.1,lane q.1.2 q.2.2))
  observe mix next

set_option maxRecDepth 8192
set_option maxHeartbeats 4000000

theorem linked : src.1 = Check.actual.1 := by decide

theorem lowered (scratch : State Slot) (q : Q) (events : List Event) :
    trace (sample (machine src) (project Check.actual.2 scratch)) q events =
      trace (impl src) q events := by
  unfold impl
  rw [Check.matchesRule, ← linked]
  exact (lowerTrace (machine src) src.1 scratch q events).symm

theorem sourceLayout (q : Q) (i : Event) : impl src q i = circuit Bool.xor q i := by
  obtain ⟨r,en,d⟩ := i
  cases r with
  | none => rfl
  | some level => cases level <;> rfl

theorem emittedLayout (q : Q) (i : Event) : impl dst q i = circuit loweredMix q i := by
  obtain ⟨r,en,d⟩ := i
  cases r with
  | none => rfl
  | some level => cases level <;> rfl

private theorem muxCorrect (en a b : Bool) : mux en a b = (if en then a else b) := by
  cases en <;> cases a <;> cases b <;> rfl

private theorem reference (mix : Bool → Bool → Bool) (h : ∀ a b, mix a b = Bool.xor a b)
    (q : Q) (i : Event) : circuit mix q i = spec q i := by
  unfold circuit spec pipe observe
  dsimp only
  rw [h,h,muxCorrect,muxCorrect,muxCorrect,muxCorrect]
  obtain ⟨r,en,d⟩ := i
  cases r with
  | none => rfl
  | some level => cases level <;> cases en <;> rfl

theorem steps (q : Q) (i : Event) :
    impl src q i = spec q i ∧ impl dst q i = spec q i := by
  rw [sourceLayout,emittedLayout]
  exact ⟨reference _ (fun _ _ => rfl) q i, reference _ fourNand q i⟩

theorem traces (q : Q) (events : List Event) :
    trace (impl src) q events = trace spec q events ∧
    trace (impl dst) q events = trace spec q events :=
  ⟨traceEq _ _ (fun s i => (steps s i).1) q events,
   traceEq _ _ (fun s i => (steps s i).2) q events⟩

theorem emittedLane (pick : Word → Bool) (q : Q) (events : List Event) :
    (trace (impl dst) q events).map (fun row => projectQ pick row.1) =
    (trace (pipe (projectQ pick ((false,true),(true,false))) id)
      (projectQ pick q) (events.map (projectI pick))).map Prod.fst := by
  rw [(traces q events).2]
  exact lane pick _ _ q events

end Lanes
