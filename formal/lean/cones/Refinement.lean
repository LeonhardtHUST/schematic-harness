import Wide

open Cones Lowering Sequential

namespace Wide

def drivers (g : Graph) (s : State Nat) := g.2.1.map (run g.1 s)
def outputs (g : Graph) (s : State Nat) := g.2.2.map (run g.1 s)

-- Internal addresses can be initialized independently in the two circuits.
-- Only the 25 data, enable and old state bits must agree.
theorem equivalent (s t : State Nat) (h : ∀ i, i < 25 → s i = t i) :
    drivers src s = drivers dst t ∧ outputs src s = outputs dst t :=
  ⟨assemble 25 _ _ _ _ allDrivers s t h, assemble 25 _ _ _ _ allOutputs s t h⟩

-- Q and data are in MSB-first order. decode fixes input addresses to the
-- reversed scalar declarations. Each event is one falling edge with a
-- synchronous high-active reset, an enable and the current byte.
abbrev Q := List Bool
abbrev Event := Bool × Bool × (Nat → Bool)

def seed (q : Q) (e : Event) (i : Nat) :=
  if i < 8 then q.getD (15-i) false
  else if i = 8 then e.2.1
  else if i < 17 then q.getD (16-i) false
  else if i < 25 then e.2.2 (24-i) else false

def machine (g : Graph) : Machine Q Event where
  seed := seed
  resetting e := e.1
  reset := resetBits
  unpack := id
  drivers := g.2.1
  outputs := g.2.2

def impl (g : Graph) := sample (machine g) (run g.1)

theorem stepEq (q : Q) (e : Event) : impl src q e = impl dst q e := by
  let next (g : Graph) := if e.1 then (machine src).reset else drivers g (seed q e)
  have h : next src = next dst := by
    dsimp only [next]
    rw [(equivalent (seed q e) (seed q e) (fun _ _ => rfl)).1]
  change (next src,outputs src (seed (next src) e)) = (next dst,outputs dst (seed (next dst) e))
  rw [h,(equivalent (seed (next dst) e) (seed (next dst) e) (fun _ _ => rfl)).2]

theorem traces (q : Q) (events : List Event) : trace (impl src) q events = trace (impl dst) q events :=
  traceEq _ _ stepEq q events

end Wide
