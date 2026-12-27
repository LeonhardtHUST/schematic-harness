import ConeInputs
import PinLogic

namespace ConeBoard
open Lean HDL Scaled ConeInputs Pins
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000
elab "readRows" : term => do
  let raw ← IO.FS.readFile "physical.json"
  match Json.parse raw >>= fromJson? (α := Rows) with
  | .ok rows => return toExpr (raw,rows)
  | .error msg => throwError "Invalid wiring: {msg}"
noncomputable def board : String × Rows := readRows

-- The unindexed checker exceeds the memory budget on 47 physical gates.
-- Share all pin roles, part models, drivers, aliases and supply semantics.
-- The two large set checks use exact buckets. fastEquivalent below proves
-- equality to the original extraction on every table, including failures.
def uniq (xs : Names) := (index code xs).2
noncomputable def fastExtract (rows : Rows) : Option HDL.Module := do
  let [name,gnd,vcc]::ins::outs::idle::nets::aliases::labels::chips := rows | none
  let names ← pairs labels
  let alias ← pairs aliases
  let keys := alias.map Prod.fst
  guard (uniq nets && uniq idle && uniq (ins ++ outs ++ [gnd,vcc]) &&
    fastSet code (names.map Prod.fst) (ins ++ outs) && uniq (names.map Prod.snd) &&
    included code ins nets && !outs.isEmpty)
  guard (all (fun p => has p.1 outs && !has p.1 nets && has p.2 outs && !has p.2 keys) alias)
  let xs ← ins.mapM (adapted names)
  let ys ← outs.mapM (adapted names)
  let ports := xs.map (·,false) ++ ys.map (·,true)
  let observed := outs.map (fun y => (alias.lookup y).getD y)
  let gates ← components gnd vcc nets chips
  let inputsUsed := gates.bind Gate.args
  let drivers := ins.zip xs ++ [(gnd,"@" ++ gnd),(vcc,"@" ++ vcc)] ++
    gates.map (fun g => (g.net,"@" ++ g.id))
  guard (!gates.isEmpty && uniq (drivers.map Prod.fst) &&
    uniq (ins ++ outs ++ [gnd,vcc] ++ gates.map Gate.id) &&
    included code (observed ++ inputsUsed ++ gates.map Gate.net) nets && included code idle (gates.map Gate.id))
  guard (all (fun g => if has g.id idle then
      !has g.net (inputsUsed ++ observed) && all (· == gnd) g.args
    else has g.net (inputsUsed ++ observed)) gates)
  let nodes ← gates.mapM (expr drivers)
  let supplies := [(gnd,false),(vcc,true)].filter (fun x => has x.1 inputsUsed)
  let ns := nodes ++ supplies.map (fun (net,b) => ("@" ++ net, Term.bit b))
  let outputs ← (ys.zip observed).mapM fun (y,n) => do
    let driver ← drivers.lookup n
    return (y,Term.ref driver)
  return (name,ports,ns.map Prod.fst,ns ++ outputs)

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
  unfold fastExtract Pins.extract
  split
  · apply bindEq
    intro names
    apply bindEq
    intro aliases
    dsimp only [uniq]
    rw [dedup,dedup,dedup,dedup,sets,inclusion]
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
    rw [dedup,dedup,inclusion,inclusion]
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

theorem textual : spells (table board.2) board.1.data = true := by kernelBool
theorem wiring : Pins.checked board.2 frozen.2.1.1 = true :=
  (checkEq _ _).symm.trans (by kernelBool)
end ConeBoard
