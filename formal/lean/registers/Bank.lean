import Sequential

open Lowering Sequential

namespace Bank

abbrev Q := List Bool
-- Event = rising edge, actual rst_n level, external data. A non-rising
-- event can assert reset or simply change the data without clocking.
abbrev Event := Bool × Bool × State Nat
-- Q and D addresses, then logical reset value.
abbrev Bit := Nat × Nat × Bool
-- Actual Q and D addresses, then PRE and CLR connections.
-- true means connected to rst_n, false means tied high.
abbrev Cell := Nat × Nat × Bool × Bool

def connect (b : Bit) : Cell := (b.1,b.2.1,b.2.2,!b.2.2)

def sampleBit (s : State Nat) (e : Event) (b : Bit) :=
  if !e.2.1 then b.2.2 else if e.1 then s b.2.1 else s b.1

def sampleCell (s : State Nat) (e : Event) (c : Cell) :=
  let pre := c.2.2.1 && !e.2.1
  let clr := c.2.2.2 && !e.2.1
  -- Both asserted is excluded by connect. The remaining rows choose
  -- asynchronous clear or preset, data at a rising edge, or old Q.
  if clr then false else if pre then true else if e.1 then s c.2.1 else s c.1

theorem exclusive (b : Bit) : (connect b).2.2.1 ≠ (connect b).2.2.2 := by
  obtain ⟨q,d,r⟩ := b
  cases r <;> intro h <;> contradiction

theorem one (s : State Nat) (e : Event) (b : Bit) :
    sampleCell s e (connect b) = sampleBit s e b := by
  obtain ⟨q,d,r⟩ := b
  obtain ⟨edge,rst,data⟩ := e
  cases r <;> cases rst <;> rfl

theorem all (bits : List Bit) (cells : List Cell) (h : cells = bits.map connect)
    (s : State Nat) (e : Event) :
    cells.map (sampleCell s e) = bits.map (sampleBit s e) := by
  subst cells
  induction bits with
  | nil => rfl
  | cons b bs ih => rw [List.map,List.map,List.map,one,ih]

abbrev Code := List (Gate Nat)
abbrev Design := Code × List Nat × List Bit × List Cell

-- Bind Q pins as inputs before executing the acyclic combinational cut.
-- All D pins see the same old Q. Observations use the updated state.
def bindQ (external : State Nat) : List Bit → Q → State Nat
  | [], _ => external
  | b :: bs, q => write (bindQ external bs (q.drop 1)) b.1 (q.head?.getD false)

def evaluate (g : Design) (q : Q) (e : Event) :=
  run g.1 (bindQ e.2.2 g.2.2.1 q)

def sample (g : Design) (update : State Nat → Event → Q) (q : Q) (e : Event) :=
  let next := update (evaluate g q e) e
  (next,g.2.1.map (evaluate g next e))

def logical (g : Design) := sample g (fun s e => g.2.2.1.map (sampleBit s e))
def physical (g : Design) := sample g (fun s e => g.2.2.2.map (sampleCell s e))
def conforms (g : Design) := g.2.2.2 = g.2.2.1.map connect

theorem stepEq (g : Design) (h : conforms g) (q : Q) (e : Event) :
    physical g q e = logical g q e := by
  unfold physical logical sample
  dsimp only
  rw [all _ _ h]

theorem traces (g : Design) (h : conforms g) (q : Q) (events : List Event) :
    trace (physical g) q events = trace (logical g) q events :=
  traceEq _ _ (stepEq g h) q events
end Bank
