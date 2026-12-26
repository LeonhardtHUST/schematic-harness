import GateDecoder

open Lean Lowering
namespace Hosts

abbrev Program := List (Gate Nat) × Nat × Nat
abbrev Versions := Program × Program × Program

-- Check the exact input order produced by GateDecoder (reverse declarations).
-- In the half adder, SUM and COUT switch places in the exported declarations.
def program (src : Json) (mixed : Bool) : Except String Program := do
  let name := if mixed then "mixed" else "half"
  unless (← src.getObjVal? "module") == .str name do throw "wrong module"
  let g ← Check.decodeSource src
  let inputs := if mixed then ["C","B","A"] else ["B","A"]
  unless g.inputs == inputs && g.outputs.length == 2 do throw "wrong interface"
  let root := fun port => do
    let i ← Check.lookup g.outputs port
    let some r := g.roots.get? i | throw "missing driver"
    pure r
  let (lo,hi) := if mixed then ("Y","Z") else ("SUM","COUT")
  return (g.code, ← root lo, ← root hi)

def versions (file : Json) (mixed : Bool) : Except String Versions := do
  let get := fun key => do program (← file.getObjVal? key) mixed
  return (← get "source", ← get "assign", ← get "structural")

abbrev Archive := Versions × Versions × Versions

def decode (text : String) : Except String Archive := do
  let file ← Json.parse text
  return (← versions (← file.getObjVal? "dsh") false,
          ← versions (← file.getObjVal? "nand") false,
          ← versions (← file.getObjVal? "siyuan") true)

elab "readHosts" : term => do
  let text ← IO.FS.readFile "hosts.json"
  match decode text with
  | .ok archive => return toExpr (text, archive)
  | .error e => throwError "host graph: {e}"

def frozen : String × Archive := readHosts
def halfInput := frozen.2.1.1
def halfAssign := frozen.2.1.2.1
def halfStructural := frozen.2.1.2.2
def nandInput := frozen.2.2.1.1
def nandAssign := frozen.2.2.1.2.1
def nandStructural := frozen.2.2.1.2.2
def mixedInput := frozen.2.2.2.1
def mixedAssign := frozen.2.2.2.2.1
def mixedStructural := frozen.2.2.2.2.2

def observed (p : Program) (init : State Nat) :=
  let value := run p.1 init
  (value p.2.1).toNat + 2 * (value p.2.2).toNat

def half (p : Program) (a b : Bool) (init : State Nat) :=
  observed p (fun | 0 => b | 1 => a | i => init i)

def mixed (p : Program) (a b c : Bool) (init : State Nat) :=
  observed p (fun | 0 => c | 1 => b | 2 => a | i => init i)

-- Frozen independent table, with input index A + 2*B + 4*C and output Y + 2*Z.
def table : Bool → Bool → Bool → Nat
  | false, false, false => 0
  | true,  false, false => 2
  | false, true,  false => 3
  | true,  true,  false => 2
  | false, false, true  => 2
  | true,  false, true  => 2
  | false, true,  true  => 2
  | true,  true,  true  => 2

set_option maxRecDepth 8192
set_option maxHeartbeats 4000000

theorem halfInputCorrect (a b : Bool) (init : State Nat) :
    half halfInput a b init = a.toNat + b.toNat := by
  cases a <;> cases b <;> rfl

theorem halfAssignCorrect (a b : Bool) (init : State Nat) :
    half halfAssign a b init = a.toNat + b.toNat := by
  cases a <;> cases b <;> rfl

theorem halfStructuralCorrect (a b : Bool) (init : State Nat) :
    half halfStructural a b init = a.toNat + b.toNat := by
  cases a <;> cases b <;> rfl

theorem nandInputCorrect (a b : Bool) (init : State Nat) :
    half nandInput a b init = a.toNat + b.toNat := by
  cases a <;> cases b <;> rfl

theorem nandAssignCorrect (a b : Bool) (init : State Nat) :
    half nandAssign a b init = a.toNat + b.toNat := by
  cases a <;> cases b <;> rfl

theorem nandStructuralCorrect (a b : Bool) (init : State Nat) :
    half nandStructural a b init = a.toNat + b.toNat := by
  cases a <;> cases b <;> rfl

theorem mixedInputCorrect (a b c : Bool) (init : State Nat) :
    mixed mixedInput a b c init = table a b c := by
  cases a <;> cases b <;> cases c <;> rfl

theorem mixedAssignCorrect (a b c : Bool) (init : State Nat) :
    mixed mixedAssign a b c init = table a b c := by
  cases a <;> cases b <;> cases c <;> rfl

theorem mixedStructuralCorrect (a b c : Bool) (init : State Nat) :
    mixed mixedStructural a b c init = table a b c := by
  cases a <;> cases b <;> cases c <;> rfl

end Hosts
