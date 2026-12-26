import Capture

open Lean Bank Capture Lowering Sequential
namespace AuditBank

def expectedExclusive := ∀ (b : Bit), (connect b).2.2.1 ≠ (connect b).2.2.2
def expectedOne := ∀ (s : State Nat) (e : Event) (b : Bit),
    sampleCell s e (connect b) = sampleBit s e b
def expectedAll := ∀ (bits : List Bit) (cells : List Cell), cells = bits.map connect →
    ∀ (s : State Nat) (e : Event), cells.map (sampleCell s e) = bits.map (sampleBit s e)
def expectedStep := ∀ (g : Design), conforms g → ∀ (q : Q) (e : Event),
    physical g q e = logical g q e
def expectedTraces := ∀ (g : Design), conforms g → ∀ (q : Q) (events : List Event),
    trace (physical g) q events = trace (logical g) q events
def expectedW1 := conforms w1
def expectedW3 := conforms w3
def expectedW8 := conforms w8
def expectedFunction := ∀ (w : Nat) (s : State Nat),
    expected w s mux = expected w s Capture.select
def expectedContract := ∀ (s : State Nat),
    drivers w1 s = expected 1 s Capture.select ∧
    drivers w3 s = expected 3 s Capture.select ∧
    drivers w8 s = expected 8 s Capture.select
def expectedAllTraces := ∀ (q : Q) (es : List Event),
    trace (physical w1) q es = trace (logical w1) q es ∧
    trace (physical w3) q es = trace (logical w3) q es ∧
    trace (physical w8) q es = trace (logical w8) q es

run_cmd do
  for (name,target) in [(``exclusive,``expectedExclusive),(``Bank.one,``expectedOne),
      (``Bank.all,``expectedAll),(``stepEq,``expectedStep),(``Bank.traces,``expectedTraces),
      (``oneBit,``expectedW1),(``threeBits,``expectedW3),(``eightBits,``expectedW8),
      (``Capture.function,``expectedFunction),(``contract,``expectedContract),
      (``allTraces,``expectedAllTraces)] do
    let .thmInfo th ← getConstInfo name | throwError "expected theorem {name}"
    let defn ← getConstInfoDefn target
    unless th.type == defn.value do throwError "wrong target: {name}"

set_option maxRecDepth 32768
theorem binding : frozen = readCapture := rfl

#print axioms exclusive
#print axioms Bank.one
#print axioms Bank.all
#print axioms stepEq
#print axioms Bank.traces
#print axioms oneBit
#print axioms threeBits
#print axioms eightBits
#print axioms Capture.function
#print axioms contract
#print axioms allTraces
#print axioms binding
end AuditBank
