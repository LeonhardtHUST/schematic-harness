import ExchangeOriginal

namespace Exchange.Original
open Lean HDL Pins
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def expected :=
  describes (schematic board.2 files.2.2.2) files.1 ∧
  describes (contract board.2) files.2.1 ∧
  identity.bind String.data = files.2.2.1.data ∧
  describes (render board.2) logical ∧ Pins.Bound board UserCircuit.frozen

def expectedFiles := files = readOriginal ∧ logical = readLogical ∧ board = readRows ∧
    UserCircuit.frozen = readBundleFiles

theorem binding : files = readOriginal ∧ logical = readLogical ∧ board = readRows ∧
    UserCircuit.frozen = readBundleFiles := ⟨rfl,rfl,rfl,rfl⟩

def expectedArithmetic :=
  ∃ r m, UserCircuit.frozen.2.2.2 = some r ∧ Valid r ∧
    Pins.extract board.2 = some m ∧ Adds (HDL.source r) ∧
    Adds (HDL.source UserCircuit.frozen.2.2.1) ∧ Adds m

-- Check the arithmetic law itself as well as the theorem that uses it.
def expectedEquation (s v : Values) :=
  (v "SUM").toNat + 2 * (v "COUT").toNat = (s "A").toNat + (s "B").toNat + (s "CIN").toNat

def expectedSolutions (m : HDL.Module) :=
  (∀ s, ∃ v, Solution m s v) ∧ ∀ s v, Solution m s v → addition s v

run_cmd do
  for (name,goal) in [(``Exchange.Original.bound,``expected),(``binding,``expectedFiles),
      (``arithmetic,``expectedArithmetic)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem: {name}"
    let target ← getConstInfoDefn goal
    unless th.type == target.value do throwError "wrong target: {name}"
  for (name,goal) in [(``addition,``expectedEquation),(``Adds,``expectedSolutions)] do
    unless (← getConstInfoDefn name).value == (← getConstInfoDefn goal).value do
      throwError "wrong property: {name}"

#print axioms Exchange.Original.bound
#print axioms Exchange.Original.binding
#print axioms Exchange.Original.arithmetic
end Exchange.Original
