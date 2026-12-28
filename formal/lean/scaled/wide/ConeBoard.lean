import ConeInputs
import ConeLookup

namespace ConeBoard
open Lean HDL Scaled ConeInputs Pins ConeLookup
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

private def readTable : Elab.Term.TermElabM (String × Rows) := do
  let raw ← IO.FS.readFile "physical.json"
  match Json.parse raw >>= fromJson? (α := Rows) with
  | .ok rows => return (raw,rows)
  | .error msg => throwError "Invalid wiring: {msg}"
elab "readRows" : term => do return toExpr (← readTable)
noncomputable def board : String × Rows := readRows

-- Keep the original part, power and alias rules. The indexed lookups
-- below are proved equal to Pins.extract for all tables, including errors.
def getComponents (rows : Rows) : Option (List Gate) := do
  let [_,gnd,vcc]::_::_::_::nets::_::_::chips := rows | none
  components gnd vcc nets chips

noncomputable def assemble (rows : Rows) (parts : Option (List Gate)) : Option HDL.Module := do
  let [name,gnd,vcc]::ins::outs::idle::nets::aliases::labels::_ := rows | none
  let names ← checkedPairs labels
  let alias ← pairs aliases
  let keys := alias.map Prod.fst
  guard (uniq nets && uniq idle && uniq (ins ++ outs ++ [gnd,vcc]) &&
    fastSet code (names.map Prod.fst) (ins ++ outs) && uniq (names.map Prod.snd) &&
    included code ins nets && !outs.isEmpty)
  guard (all (fun p => has p.1 outs && !has p.1 nets && has p.2 outs && !has p.2 keys) alias)
  let xs ← ins.mapM (fastAdapted names)
  let ys ← outs.mapM (fastAdapted names)
  let ports := xs.map (·,false) ++ ys.map (·,true)
  let observed := outs.map (fun y => (alias.lookup y).getD y)
  let gates ← parts
  let inputsUsed := gates.bind Gate.args
  let drivers := ins.zip xs ++ [(gnd,"@" ++ gnd),(vcc,"@" ++ vcc)] ++
    gates.map (fun g => (g.net,"@" ++ g.id))
  guard (!gates.isEmpty && uniq (drivers.map Prod.fst) &&
    uniq (ins ++ outs ++ [gnd,vcc] ++ gates.map Gate.id) &&
    included code (observed ++ inputsUsed ++ gates.map Gate.net) nets && included code idle (gates.map Gate.id))
  guard (all (used (index code (inputsUsed ++ observed)).1 idle gnd) gates)
  let nodes ← gates.mapM (fastExpr drivers)
  let supplies := [(gnd,false),(vcc,true)].filter (fun x => has x.1 inputsUsed)
  let ns := nodes ++ supplies.map (fun (net,b) => ("@" ++ net, Term.bit b))
  let outputs ← (ys.zip observed).mapM (fastOut drivers)
  return (name,ports,ns.map Prod.fst,ns ++ outputs)

noncomputable def fastExtract (rows : Rows) := assemble rows (getComponents rows)

noncomputable def fastGraph (m g : HDL.Module) :=
  decide (m.1 = g.1) && (decide (m.2.1 = g.2.1) && fastSet (fun x => code x.1) (equations m) (equations g))

noncomputable def fastChecked (rows : Rows) (g : HDL.Module) :=
  match fastExtract rows with
  | none => false
  | some m => fastGraph m g

private theorem bindEq {α β : Type} (x : Option α) (f g : α → Option β)
  (eq : ∀ i, f i = g i) : (x >>= f) = (x >>= g) := by
  cases x with
  | none => rfl
  | some y => exact eq y

theorem fastEquivalent (rows : Rows) : fastExtract rows = Pins.extract rows := by
  unfold fastExtract assemble Pins.extract
  split
  · rw [pairsEq]
    apply bindEq
    intro names
    apply bindEq
    intro aliases
    dsimp only [uniq]
    rw [dedup,dedup,dedup,dedup,sets,inclusion,mapEq (adaptEq names),mapEq (adaptEq names)]
    apply bindEq
    intro _
    apply bindEq
    intro _
    apply bindEq
    intro xs
    apply bindEq
    intro ys
    apply bindEq
    intro gates
    rw [dedup,dedup,inclusion,inclusion,usage,mapEq (exprEq _),outputsEq]
  · rename_i h
    split
    · exact False.elim (h _ _ _ _ _ _ _ _ _ _ rfl)
    · rfl

theorem checkEq (rows : Rows) (g : HDL.Module) : fastChecked rows g = Pins.checked rows g := by
  unfold fastChecked Pins.checked
  rw [fastEquivalent]
  cases Pins.extract rows with
  | none => rfl
  | some m => exact show fastGraph m g = matchesGraph m g by rw [fastGraph,sets,matchesGraph]

-- Quote two intermediate values to let the kernel release each reduction
-- cache before checking the next equality. Neither value is trusted.
local instance : ToExpr Gate where
  toTypeExpr := mkConst ``Gate
  toExpr g := mkApp4 (mkConst ``Gate.mk) (toExpr g.id) (toExpr g.op) (toExpr g.args) (toExpr g.net)

elab "readHints" : term => do
  let (_,rows) ← readTable
  return toExpr (getComponents rows, (Pins.extract rows).getD default)

noncomputable def hints : Option (List Gate) × HDL.Module := readHints

theorem textual : spells (table board.2) board.1.data = true := by kernelEq
theorem partsEq : getComponents board.2 = hints.1 := by kernelEq
theorem assembleEq : assemble board.2 hints.1 = some hints.2 := by kernelEq
theorem graphEq : fastGraph hints.2 frozen.2.1.1 = true := by kernelEq
theorem wiring : Pins.checked board.2 frozen.2.1.1 = true := by
  rw [← checkEq, fastChecked, fastExtract, partsEq, assembleEq]
  exact graphEq
end ConeBoard
