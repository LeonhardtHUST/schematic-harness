import GateDecoder
import Fusion

open Lean Lowering Fusion

namespace VerifyFusion

abbrev Data := List Nat × List (Gate Nat) × List (Gate Nat) × List (Nat × Nat) × List String × List String

def decode (text : String) : Except String Data := do
  let file ← Json.parse text
  let src ← file.getObjVal? "source"
  let dst ← file.getObjVal? "target"
  Check.checkInterface src dst
  let s ← Check.decodeSource src
  let resolve := Check.lookup s.original
  let nodes ← (← dst.getObjVal? "nodes").getArr?
  let after ← Check.gates nodes s.inputs s.outputs resolve
  let mut pairs := []
  for pair in (← (← file.getObjVal? "witness").getArr?) do
    let removed ← resolve (← (← pair.getObjVal? "removed").getStr?)
    let kept ← resolve (← (← pair.getObjVal? "kept").getStr?)
    pairs := (removed,kept) :: pairs
  return (s.roots, s.code, after, pairs.reverse, s.inputs, s.outputs)

elab "readFusion" : term => do
  let text ← IO.FS.readFile "fusion.json"
  match decode text with
  | .ok data => return toExpr (text, data)
  | .error e => throwError "fusion: {e}"

def frozen : String × Data := readFusion
def roots := frozen.2.1
def before := frozen.2.2.1
def after := frozen.2.2.2.1
def pairs := frozen.2.2.2.2.1
def ports := frozen.2.2.2.2.2

-- A witness suggests a segmentation only. Reconstruct both complete lists,
-- including operation codes and operands, then check them against disk.
def plan : List (Gate Nat) → List (Nat × Nat) → List Block
  | [], _ => []
  | [g], _ => [.keep g]
  | g :: h :: gs, pairs =>
    match pairs with
    | [] => .keep g :: plan (h :: gs) []
    | (d,k) :: rest =>
      if g.2.1 == d then .fuse d k g.2.2.1 g.2.2.2 :: plan gs rest
      else .keep g :: plan (h :: gs) pairs

def blocks := plan before pairs

set_option maxRecDepth 8192
set_option maxHeartbeats 4000000

theorem admissible : safe roots blocks = true := by decide

theorem matchesRule : source blocks = before ∧ target blocks = after ∧ witness blocks = pairs := by
  decide

theorem equivalent (s : State Nat) (i : Nat) (h : roots.contains i = true) :
    run before s i = run after s i := by
  rw [← matchesRule.1, ← matchesRule.2.1]
  exact preserves roots blocks s admissible i h

end VerifyFusion
