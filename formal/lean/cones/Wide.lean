import GateDecoder
import Cones
import Sequential

open Lean Lowering Cones Sequential

namespace Wide

-- The two lists contain all sixteen D inputs and all sixteen external
-- outputs, respectively, in declaration order (including ascending ranges).
abbrev Graph := Code × Wires × Wires
abbrev Binding := (String × String × String × String) × Graph × Graph
def resetBits := List.replicate 8 false ++ [true,false,true,false,false,true,false,true]

def bus (name direction : String) (indices : List Nat) : Json :=
  let bit := fun n => Json.mkObj [("index", toJson n), ("name", .str (name ++ "_" ++ toString n))]
  let pins := if indices.isEmpty then
    [Json.mkObj [("index", .null), ("name", .str name)]]
    else indices.map bit
  Json.mkObj [("name", .str name), ("direction", .str direction),
    ("left", toJson indices.head?), ("right", toJson indices.getLast?),
    ("width", toJson pins.length), ("bits", toJson pins)]

def decode (text : String) : Except String Graph := do
  let ir ← Json.parse text
  let asc := List.range 8
  let desc := asc.map (fun i => 15 - i)
  let stage := asc.map (fun i => i + 4)
  let ports := [bus "data" "input" asc, bus "q" "output" desc,
    bus "clk" "input" [], bus "rst" "input" [], bus "en" "input" [], bus "mix" "output" asc]
  let state := [bus "q" "state" desc,bus "stage" "state" stage]
  unless (← ir.getObjVal? "ir_version") == .str "sequential-vector/1.0" &&
    (← ir.getObjVal? "ports") == toJson ports &&
    (← ir.getObjVal? "state") == toJson state do throw "bus order mismatch"
  let core ← ir.getObjVal? "core"
  let logic ← core.getObjVal? "logic"
  let bits := fun (p : String) (xs : Wires) => xs.map (fun i => p ++ toString i)
  let names := bits "data_" asc ++ bits "q_" desc ++ ["clk","rst","en"] ++ bits "mix_" asc
  unless (← core.getObjVal? "ir_version") == .str "sequential-ir/1.0" &&
    (← core.getObjVal? "portOrder") == toJson names &&
    (← logic.getObjVal? "module") == .str "wide" &&
    (← core.getObjVal? "clock") == Json.mkObj [("name", .str "clk"),("edge", .str "negedge")] &&
    (← core.getObjVal? "reset") == Json.mkObj [("name", .str "rst"),("active", toJson 1),
      ("kind", .str "sync")] do throw "control mismatch"
  let regs ← (← core.getObjVal? "registers").getArr?
  unless (← Check.namesOf regs "name") == bits "__reg_" asc ++ bits "stage_" stage
    do throw "state order mismatch"
  let reset ← regs.toList.mapM (fun r => r.getObjVal? "reset")
  unless reset == resetBits.map (fun b => toJson (if b then (1 : Nat) else 0))
    do throw "reset mismatch"
  let ds ← Check.namesOf regs "next"
  let graph ← Check.decodeSource logic
  let inputs := bits "data_" asc ++ bits "__reg_" asc ++ ["en"] ++ bits "stage_" stage
  let roots := ds ++ bits "q_" desc ++ bits "mix_" asc
  unless graph.inputs == inputs.reverse && graph.outputs.length == 32 && roots.eraseDups.length == 32
    do throw "interface mismatch"
  let root := fun name => do
    let i ← Check.lookup graph.outputs name
    let some wire := graph.roots.get? i | throw "missing driver"
    return wire
  let wires ← roots.mapM root
  return (graph.code,wires.take 16,wires.drop 16)

elab "readWide" : term => do
  let input ← IO.FS.readFile "wide.sv"
  let output ← IO.FS.readFile "emitted.sv"
  let first ← IO.FS.readFile "sequential.json"
  let last ← IO.FS.readFile "readback.json"
  match decode first, decode last with
  | .ok a, .ok b => return toExpr ((input,output,first,last),a,b)
  | .error e, _ | _, .error e => throwError "wide: {e}"

def frozen : Binding := readWide
def src := frozen.2.1
def dst := frozen.2.2

set_option maxRecDepth 32768
set_option maxHeartbeats 10000000

theorem dimensions :
    (src.2.1.length,src.2.2.length,dst.2.1.length,dst.2.2.length) = (16,16,16,16) := by decide

theorem allDrivers : check 25 src.1 dst.1 src.2.1 dst.2.1 = true := by decide
theorem allOutputs : check 25 src.1 dst.1 src.2.2 dst.2.2 = true := by decide

end Wide
