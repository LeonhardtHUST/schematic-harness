import PinLogic
import Prove

namespace Pins
open Lean HDL UserCircuit
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

elab "readRows" : term => do
  let raw ← IO.FS.readFile "physical.json"
  match Json.parse raw >>= fromJson? (α := Rows) with
  | .ok rows => return toExpr (raw,rows)
  | .error msg => throwError "Invalid wiring: {msg}"

def board : String × Rows := readRows

def Bound (w : String × Rows) (b : Bundle) :=
  (table w.2).bind String.data = w.1.data ∧ (bundle b).bind String.data = b.1.data ∧ Verified b ∧
  ∃ m, extract w.2 = some m ∧ Equivalent m (source b.2.2.1)

theorem json : spells (table board.2) board.1.data = true ∧
    spells (bundle frozen) frozen.1.data = true := by decide
theorem wiring : checked board.2 frozen.2.1.1 = true := by decide
theorem bound : Bound board frozen :=
  ⟨exactText _ _ json.1,exactText _ _ json.2,correct,physical _ _ _ wiring correct.2.1⟩
end Pins
