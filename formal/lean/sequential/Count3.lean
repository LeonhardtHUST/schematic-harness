import GateDecoder
import Sequential

open Lean Lowering Sequential

namespace Count3

-- A trace may use different representations of the state on its two sides.
-- The observation type is shared, so every sampled output is checked as well.
theorem traceRefines {Q R I O : Type} (impl : Q → I → Q × O) (spec : R → I → R × O)
    (encode : Q → R)
    (h : ∀ q i, Prod.map encode id (impl q i) = spec (encode q) i)
    (q : Q) (events : List I) :
    (trace impl q events).map (Prod.map encode id) = trace spec (encode q) events := by
  induction events generalizing q with
  | nil => rfl
  | cons i rest ih =>
    rw [Sequential.trace, Sequential.trace, List.map, h]
    apply congrArg (List.cons _)
    rw [ih, ← h]
    rfl

abbrev Q := Bool × Bool × Bool
abbrev Event := Bool × Bool
abbrev Design := List (Gate Nat) × Q × List Nat × List Nat
abbrev Files := (String × String × String × String) × Design × Design

def decode (s : String) : Except String Design := do
  let ir ← Json.parse s
  let logic ← ir.getObjVal? "logic"
  unless (← ir.getObjVal? "ir_version") == .str "sequential-ir/1.0" &&
    (← logic.getObjVal? "module") == .str "count3" &&
    (← ir.getObjVal? "portOrder") == toJson (["clk","rst","en","q0","q1","q2"] : List String) &&
    (← ir.getObjVal? "clock") == Json.mkObj [("name", .str "clk"), ("edge", .str "negedge")] &&
    (← ir.getObjVal? "reset") == Json.mkObj [("name", .str "rst"), ("active", toJson 1),
      ("kind", .str "sync")] do throw "control or interface mismatch"
  let regs ← (← ir.getObjVal? "registers").getArr?
  let qs ← Check.namesOf regs "name"
  let ds ← Check.namesOf regs "next"
  let graph ← Check.decodeSource logic
  let publicNames := ["q0","q1","q2"]
  unless qs.length == 3 && graph.inputs == qs.reverse ++ ["en"] &&
    graph.outputs.length == 6 && !ds.any publicNames.contains do throw "wrong count3 ports"
  -- The original graph interleaves D and public output ports. Re-emission
  -- groups them differently. Resolve both lists by name on each side.
  let root := fun (name : String) => do
    let index ← Check.lookup graph.outputs name
    let some n := graph.roots.get? index | throw "missing driver"
    return n
  let resetBit := fun (reg : Json) => do
    let bit ← (← reg.getObjVal? "reset").getNat?
    unless bit < 2 do throw "bad reset bit"
    return bit == 1
  let [a,b,c] ← regs.toList.mapM resetBit | throw "expected three registers"
  return (graph.code, (a,b,c), ← ds.mapM root, ← publicNames.mapM root)

elab "loadCount3" : term => do
  let input ← IO.FS.readFile "counter.sv"
  let output ← IO.FS.readFile "count3/emitted.sv"
  let first ← IO.FS.readFile "count3/sequential.json"
  let last ← IO.FS.readFile "count3/readback.json"
  match decode first, decode last with
  | .ok a, .ok b => return toExpr ((input,output,first,last),a,b)
  | .error e, _ | _, .error e => throwError "count3: {e}"

def frozen : Files := loadCount3
def src := frozen.2.1
def dst := frozen.2.2

def machine (d : Design) : Machine Q Event where
  seed q i := fun j => match j with
    | 0 => q.2.2
    | 1 => q.2.1
    | 2 => q.1
    | 3 => i.2
    | _ => false
  resetting i := i.1
  reset := d.2.1
  -- decode checks exactly three D ports, one per register.
  unpack xs := (xs.getD 0 false, xs.getD 1 false, xs.getD 2 false)
  drivers := d.2.2.1
  outputs := d.2.2.2

def impl (d : Design) := sample (machine d) (run d.1)
def unsigned (q : Q) : Nat := q.1.toNat + 2*q.2.1.toNat + 4*q.2.2.toNat
def spec (count : Nat) (i : Event) : Nat × List Bool :=
  let next := if i.1 then 0 else (count + i.2.toNat) % 8
  (next, [decide (next % 2 = 1), decide ((next / 2) % 2 = 1), decide (next / 4 = 1)])

set_option maxRecDepth 8192
set_option maxHeartbeats 4000000

theorem steps (q : Q) (i : Event) :
    Prod.map unsigned id (impl src q i) = spec (unsigned q) i ∧
    Prod.map unsigned id (impl dst q i) = spec (unsigned q) i := by
  obtain ⟨a,b,c⟩ := q
  obtain ⟨rst,en⟩ := i
  cases a <;> cases b <;> cases c <;> cases rst <;> cases en <;> decide

theorem traces (q : Q) (events : List Event) :
    (trace (impl src) q events).map (Prod.map unsigned id) = trace spec (unsigned q) events ∧
    (trace (impl dst) q events).map (Prod.map unsigned id) = trace spec (unsigned q) events :=
  ⟨traceRefines _ _ _ (fun s i => (steps s i).1) q events,
   traceRefines _ _ _ (fun s i => (steps s i).2) q events⟩
end Count3
