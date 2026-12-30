import Exchange

namespace Exchange
open Lean HDL Pins
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def expected :=
  (∃ chunks, render board.2 = some chunks ∧ chunks.bind String.data = logical.data) ∧
  Pins.Bound board UserCircuit.frozen

def expectedFiles :=
  logical = readLogical ∧ board = readRows ∧ UserCircuit.frozen = readBundleFiles

theorem binding :
    logical = readLogical ∧ board = readRows ∧ UserCircuit.frozen = readBundleFiles :=
  ⟨rfl,rfl,rfl⟩

run_cmd do
  for (goal,spec) in [(``Exchange.bound,``expected),(``Exchange.binding,``expectedFiles)] do
    let .thmInfo th ← getConstInfo goal | throwError "expected theorem: {goal}"
    let target ← getConstInfoDefn spec
    unless th.type == target.value do throwError "wrong target: {goal}"

#print axioms Exchange.bound
#print axioms Exchange.binding
end Exchange
