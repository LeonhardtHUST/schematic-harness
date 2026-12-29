import ConeInputs

open Lean HDL Scaled ConeInputs
namespace Prepared
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- Shared scheduling is independent of the requested subset. Quote the
-- intermediate tables once. Each table must be definitionally equal to
-- the one used in expand. Cap traversal of high-fanout expressions.
abbrev Table := Tree Net
private def remaining : HDL.Term → Nat → Nat
  | _, 0 => 0
  | .inv t, n+1 => remaining t n
  | .bin _ a b, n+1 => remaining b (remaining a n)
  | .mux a b c, n+1 => remaining c (remaining b (remaining a n))
  | _, n+1 => n

private def budget : Table → Nat → Nat
  | _, 0 => 0
  | .leaf xs, n+1 => xs.foldl (fun k e => remaining e.2 k) n
  | .fork l r, n+1 => budget r (budget l n)

private def quoteTable : Table → Expr
  | .leaf xs => mkApp2 (mkConst ``Tree.leaf) (toTypeExpr Net) (toExpr xs)
  | .fork l r => mkApp3 (mkConst ``Tree.fork) (toTypeExpr Net) (quoteTable l) (quoteTable r)

local instance : ToExpr Table where
  toTypeExpr := mkApp (mkConst ``Tree) (toTypeExpr Net)
  toExpr := quoteTable

private def hint (p : Program) : Option Table :=
  let t := terms p (empty 8)
  if budget t 20000 = 0 then none else some t

elab "readTables" : term => do
  let json ← IO.FS.readFile "candidate.json"
  let raw ← IO.FS.readBinFile "actual.v"
  let text ← IO.FS.readBinFile "reference.v"
  match readBundle json (raw.data.toList.map UInt8.toNat) (text.data.toList.map UInt8.toNat) with
  | .ok ( _,d,a,some r) =>
      return toExpr (hint (schedule a),hint (order a),hint d.2,hint (schedule r),hint (order r))
  | _ => throwError "invalid tables"

noncomputable def tables : Option Table × Option Table × Option Table × Option Table × Option Table :=
  readTables
def cached (p : Program) (t : Option Table) := t.getD (terms p (empty 8))
noncomputable abbrev src := cached (schedule actual) tables.1
noncomputable abbrev graph := cached (order actual) tables.2.1
noncomputable abbrev diagram := cached frozen.2.1.2 tables.2.2.1
noncomputable abbrev reference := cached (schedule spec) tables.2.2.2.1
noncomputable abbrev decoded := cached (order spec) tables.2.2.2.2

theorem srcEq : expand (schedule actual) = resolve src := by kernelEq
theorem graphEq : expand (order actual) = resolve graph := by kernelEq
theorem diagramEq : expand frozen.2.1.2 = resolve diagram := by kernelEq
theorem referenceEq : expand (schedule spec) = resolve reference := by kernelEq
theorem decodedEq : expand (order spec) = resolve decoded := by kernelEq
end Prepared
