import GateDecoder

open Lean Lowering

namespace Check

abbrev Pair := List (Gate Nat) × List (Gate Slot)

def decode (s : String) : Except String Pair := do
  let file ← Json.parse s
  let src ← file.getObjVal? "source"
  let dst ← file.getObjVal? "target"
  checkInterface src dst
  let ⟨inputs, outputs, original, _, source⟩ ← decodeSource src
  let mut slots : List (String × Slot) := []
  let mut owners := []
  for item in (← (← file.getObjVal? "witness").getArr?) do
    let name ← (← item.getObjVal? "id").getStr?
    let owner ← lookup original name
    let wires ← (← item.getObjVal? "wires").getArr?
    unless wires.size == 3 && !owners.contains owner &&
           source.any (fun g => g.1 == 7 && g.2.1 == owner) do throw "invalid owner"
    owners := owner :: owners
    for j in [:3] do
      let wire ← wires[j]!.getStr?
      if wire.isEmpty || original.contains wire || outputs.contains wire ||
         slots.any (fun p => p.1 == wire) then throw "temporary wire collision"
      slots := (wire,j+1,owner) :: slots
  let table := slots
  let resolve := fun (id : String) => do
    if let some (_,addr) := table.find? (fun p => p.1 == id) then return addr
    return (0, ← lookup original id)
  let target ← gates (← (← dst.getObjVal? "nodes").getArr?) inputs outputs resolve
  return (source,target)

elab "readWitness" : term => do
  let text ← IO.FS.readFile "witness.json"
  match decode text with
  | .ok pair => return toExpr (text, pair)
  | .error e => throwError "witness: {e}"

def frozen : String × Pair := readWitness
def actual : Pair := frozen.2

set_option maxRecDepth 8192 in
set_option maxHeartbeats 4000000 in
theorem matchesRule : actual.2 = lower actual.1 := by decide

theorem preserves (s : State Nat) (t : State Slot) (h : Agree s t) :
    Agree (run actual.1 s) (run actual.2 t) := by
  rw [matchesRule]
  exact lowerCorrect actual.1 s t h

#print axioms matchesRule
#print axioms preserves
end Check
