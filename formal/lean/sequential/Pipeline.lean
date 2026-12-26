import Sequential
import VerifyLowering

open Lean Lowering Sequential

namespace Pipeline

abbrev Q := Bool × Bool
-- none is assertion of rst_n between edges. some r samples rst_n on a rising edge.
abbrev Event := Option Bool × Bool × Bool
abbrev Design := List (Gate Nat) × Q × List Nat × List Nat
abbrev Files := (String × String × String × String) × Design × Design

def decode (s : String) : Except String Design := do
  let ir ← Json.parse s
  let logic ← ir.getObjVal? "logic"
  unless (← ir.getObjVal? "ir_version") == .str "sequential-ir/1.0" &&
    (← ir.getObjVal? "portOrder") == toJson (["clk","rst_n","en","d","first","last","odd"] : List String) &&
    (← logic.getObjVal? "module") == .str "pipeline" &&
    (← ir.getObjVal? "clock") == Json.mkObj [("name", .str "clk"), ("edge", .str "posedge")] &&
    (← ir.getObjVal? "reset") == Json.mkObj [("name", .str "rst_n"), ("active", toJson 0),
      ("kind", .str "async")] do throw "control mismatch"
  let regs ← (← ir.getObjVal? "registers").getArr?
  unless (← Check.namesOf regs "name") == ["a","b"] do throw "wrong registers"
  let ds ← Check.namesOf regs "next"
  let graph ← Check.decodeSource logic
  unless graph.inputs == ["b","a","d","en"] &&
    graph.outputs == ds.reverse ++ ["odd","last","first"] do throw "unknown interface"
  let bit := fun (r : Json) => do
    let n ← (← r.getObjVal? "reset").getNat?
    unless n < 2 do throw "expected reset bit"
    return n == 1
  let [a,b] ← regs.toList.mapM bit | throw "expected two registers"
  let [db,da,odd,last,first] := graph.roots | throw "expected five drivers"
  return (graph.code,(a,b),[da,db],[first,last,odd])

elab "loadPipeline" : term => do
  let input ← IO.FS.readFile "source.sv"
  let output ← IO.FS.readFile "emitted.sv"
  let first ← IO.FS.readFile "sequential.json"
  let last ← IO.FS.readFile "readback.json"
  match decode first, decode last with
  | .ok a, .ok b => return toExpr ((input,output,first,last),a,b)
  | .error e, _ | _, .error e => throwError "pipeline: {e}"

def frozen : Files := loadPipeline
def src := frozen.2.1
def dst := frozen.2.2

def machine (d : Design) : Machine Q Event where
  seed q i := fun j => match j with
    | 0 => q.2
    | 1 => q.1
    | 2 => i.2.2
    | 3 => i.2.1
    | _ => false
  resetting i := !(i.1.getD false)
  reset := d.2.1
  -- Length two by construction of drivers in decode.
  unpack := fun xs => (xs.getD 0 false, xs.getD 1 false)
  drivers := d.2.2.1
  outputs := d.2.2.2

def spec (q : Q) (i : Event) : Q × List Bool :=
  let next := match i.1 with
    | some true => if i.2.1 then (i.2.2, q.1) else q
    | _ => (false,true)
  (next,[next.1,next.2,decide (next.1 ≠ next.2)])

def impl (d : Design) := sample (machine d) (run d.1)

set_option maxRecDepth 8192
set_option maxHeartbeats 4000000

theorem linked : src.1 = Check.actual.1 := by decide

theorem lowered (scratch : State Slot) (q : Q) (events : List Event) :
    trace (sample (machine src) (project Check.actual.2 scratch)) q events =
      trace (impl src) q events := by
  unfold impl
  rw [Check.matchesRule, ← linked]
  exact (lowerTrace (machine src) src.1 scratch q events).symm

theorem steps (q : Q) (i : Event) :
    impl src q i = spec q i ∧ impl dst q i = spec q i := by
  obtain ⟨a,b⟩ := q
  obtain ⟨r,en,d⟩ := i
  cases r with
  | none => cases a <;> cases b <;> cases en <;> cases d <;> decide
  | some rst => cases rst <;> cases a <;> cases b <;> cases en <;> cases d <;> decide

theorem traces (q : Q) (events : List Event) :
    trace (impl src) q events = trace spec q events ∧
    trace (impl dst) q events = trace spec q events :=
  ⟨traceEq _ _ (fun s i => (steps s i).1) q events,
   traceEq _ _ (fun s i => (steps s i).2) q events⟩

end Pipeline
