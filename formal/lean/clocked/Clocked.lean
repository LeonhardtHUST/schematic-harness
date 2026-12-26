import Lean

namespace Clocked
open Lean

-- Each instruction is one rising edge. Both traces observe the post-edge state.
def trace (step : α → ι → α) (observe : α → β) : α → List ι → List β
  | _, [] => []
  | q, i :: rest => observe (step q i) :: trace step observe (step q i) rest

theorem refine (step : α → ι → α) (observe : α → β) (spec : β → ι → β)
    (one : ∀ q i, observe (step q i) = spec (observe q) i)
    (q : α) (inputs : List ι) :
    trace step observe q inputs = trace spec id (observe q) inputs := by
  induction inputs generalizing q with
  | nil => rfl
  | cons i rest ih =>
    rw [trace, trace, ih, one]
    rfl

-- Only these two statement shapes are admitted. Distinct binary choices permit
-- actual RTL mutations to reach the semantic goals. The decoder is trusted.
def lines (s : String) := ((s.replace "\r\n" "\n").trim.splitOn "\n").map String.trim

def decodeDff (s : String) : Except String Bool := do
  let ["module dff(input logic clk, rst, d, output logic q);",
       "always_ff @(posedge clk)", rhs, "endmodule"] := lines s
    | throw "unsupported DFF header or clock"
  match rhs with
  | "q <= rst ? 1'b0 : d;" => return false
  | "q <= rst ? 1'b1 : d;" => return true
  | _ => throw "unsupported DFF assignment"

def decodeCounter (s : String) : Except String Bool := do
  let ["module counter4(input logic clk, rst, en, output logic [3:0] q);",
       "always_ff @(posedge clk)", rhs, "endmodule"] := lines s
    | throw "unsupported counter header or clock"
  match rhs with
  | "q <= rst ? 4'd0 : (en ? q + 4'd1 : q);" => return true
  | "q <= rst ? 4'd0 : (en ? q + 4'd0 : q);" => return false
  | _ => throw "unsupported counter assignment"

elab "loadRTL" : term => do
  let d ← IO.FS.readFile "dff.sv"
  let c ← IO.FS.readFile "counter4.sv"
  let .ok rst := decodeDff d | throwError "DFF decode failed"
  let .ok inc := decodeCounter c | throwError "counter decode failed"
  return toExpr ((d,c),rst,inc)

def artifact : (String × String) × Bool × Bool := loadRTL

-- Input order is (reset, data) for DFF and (reset, enable) for counter.
abbrev Input := Bool × Bool
def dffSpec (_q : Bool) (i : Input) := if i.1 then false else i.2
def dff (_q : Bool) (i : Input) := (i.1 && artifact.2.1) || (!i.1 && i.2)

theorem dffStep (q : Bool) (i : Input) : dff q i = dffSpec q i := by
  obtain ⟨r,d⟩ := i
  cases q <;> cases r <;> cases d <;> decide

theorem dffTrace (q : Bool) (inputs : List Input) :
    trace dff id q inputs = trace dffSpec id q inputs :=
  refine dff id dffSpec dffStep q inputs

abbrev Bits := Bool × Bool × Bool × Bool
def unsigned (q : Bits) : Nat :=
  let (a,b,c,d) := q
  a.toNat + 2*b.toNat + 4*c.toNat + 8*d.toNat

def countSpec (q : Nat) (i : Input) :=
  if i.1 then 0 else if i.2 then (q + 1) % 16 else q

-- The implementation propagates carry through the old bits, least significant
-- first. The specification above uses unbounded natural-number arithmetic.
def count (q : Bits) (i : Input) : Bits :=
  let (a,b,c,d) := q
  let k := i.2 && artifact.2.2
  let k1 := a && k
  let k2 := b && k1
  let k3 := c && k2
  (!i.1 && Bool.xor a k, !i.1 && Bool.xor b k1,
   !i.1 && Bool.xor c k2, !i.1 && Bool.xor d k3)

theorem countStep (q : Bits) (i : Input) :
    unsigned (count q i) = countSpec (unsigned q) i := by
  obtain ⟨a,b,c,d⟩ := q
  obtain ⟨r,e⟩ := i
  cases a <;> cases b <;> cases c <;> cases d <;> cases r <;> cases e <;> decide

theorem countTrace (q : Bits) (inputs : List Input) :
    trace count unsigned q inputs = trace countSpec id (unsigned q) inputs :=
  refine count unsigned countSpec countStep q inputs

end Clocked
