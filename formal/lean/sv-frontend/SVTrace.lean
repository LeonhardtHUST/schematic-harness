import Validation
import Sequential
import SVGrammar

open HDL
namespace SV

abbrev Q := List Bool
-- Some true and some false indicate rising and falling edges. None
-- samples between clock edges. The second field is the reset level.
abbrev Event := Option Bool × Bool × Values

def seed (s : Values) : List Reg → Q → Values
  | [], _ => s
  | r :: rs, qs => put (seed s rs (qs.drop 1)) r.1 (qs.head?.getD false)

def drivers (m : Interface) : Names := m.2.1.map fun r => r.2.1
def observed (m : Interface) : Names :=
  (m.2.2.2.1.filter (fun g => g.1.2.1 == some true)).bind (fun g => g.2.map Prod.snd)

-- All D expressions see old Q. Re-evaluate the data equations once
-- after updating the state, using the very same external sample.
def update (m : Interface) (p : Program) (q : Q) (e : Event) : Q :=
  let ctl := m.1
  let edge := e.1 == some ctl.2.1
  let reset := e.2.1 == ctl.2.2.2.1
  if reset && (edge || ctl.2.2.2.2) then m.2.1.map (fun r => r.2.2)
  else if edge then (drivers m).map (run p (seed e.2.2 m.2.1 q))
  else q

def step (m : Interface) (p : Program) (q : Q) (e : Event) :=
  let after := update m p q e
  (after,(observed m).map (run p (seed e.2.2 m.2.1 after)))

def covers (m : Interface) (a : HDL.Module) :=
  subset (drivers m) (outputs a) && subset (observed m) (outputs a)

theorem projections (a b : HDL.Module) (p r : Program)
    (ca : certified a p = true) (cb : certified b r = true) (eq : Equivalent a b)
    (ns : Names) (h : subset ns (outputs a) = true) (s : Values) :
    ns.map (run p s) = ns.map (run r s) := by
  have sameOutputs := eq.2.2.2.2 s _ _ (total _ _ ca _) (total _ _ cb _)
  induction ns with
  | nil => rfl
  | cons x xs ih =>
    rw [List.map,List.map,sameOutputs x (found _ _ (both h).1),ih (both h).2]

theorem simultaneous (m : Interface) (a b : HDL.Module) (p r : Program)
    (ca : certified a p = true) (cb : certified b r = true) (eq : Equivalent a b)
    (cov : covers m a = true) (q : Q) (e : Event) :
    step m p q e = step m r q e := by
  have sameD : update m p q e = update m r q e := by
    unfold update
    dsimp only
    rw [projections a b p r ca cb eq (drivers m) (both cov).1]
  unfold step
  dsimp only
  rw [sameD,projections a b p r ca cb eq (observed m) (both cov).2]

theorem traces (a b : Machine) (p r : Program) (h : a.1 = b.1)
    (ca : certified a.2 p = true) (cb : certified b.2 r = true)
    (eq : Equivalent a.2 b.2) (cov : covers a.1 a.2 = true)
    (q : Q) (es : List Event) :
    Sequential.trace (step a.1 p) q es = Sequential.trace (step b.1 r) q es := by
  rw [← h]
  exact Sequential.traceEq _ _ (simultaneous _ _ _ _ _ ca cb eq cov) q es

set_option synthInstance.maxSize 20000
instance : DecidableEq Machine := inferInstanceAs (DecidableEq (Interface × HDL.Module))

-- The bundle includes verbatim JSON and raw source bytes. All hints,
-- including the computed parse tree and schedules, are rechecked.
abbrev Bundle := String × Bytes × Stream × Override × Machine × Program × Machine × Program

def raw (b : Bundle) := b.2.1
def tokens (b : Bundle) := b.2.2.1
def config (b : Bundle) := b.2.2.2.1
def parsed (b : Bundle) := b.2.2.2.2.1
def left (b : Bundle) := b.2.2.2.2.2.1
def graph (b : Bundle) := b.2.2.2.2.2.2.1
def right (b : Bundle) := b.2.2.2.2.2.2.2

def Checked (b : Bundle) :=
  lex fuel (raw b) = some ((tokens b).map ascii) ∧
  (parser (config b) fuel).run (tokens b) = some (parsed b,[]) ∧
  (parsed b).1 = (graph b).1 ∧
  (parsed b).2.1 = (graph b).2.1 ∧
  (parsed b).2.2.1 = (graph b).2.2.1 ∧
  covers (parsed b).1 (parsed b).2 = true ∧
  same (parsed b).2 (graph b).2 (left b) (right b) = true

def Verified (b : Bundle) :=
  Accepts (parser (config b) fuel) (raw b) (tokens b) (parsed b) ∧
  (parsed b).1 = (graph b).1 ∧
  (parsed b).2.1 = (graph b).2.1 ∧
  (parsed b).2.2.1 = (graph b).2.2.1 ∧
  Equivalent (parsed b).2 (graph b).2 ∧
  ∀ q es, Sequential.trace (step (parsed b).1 (left b)) q es =
    Sequential.trace (step (graph b).1 (right b)) q es

theorem verified (b : Bundle) (h : Checked b) : Verified b := by
  obtain ⟨scan,parse,identity,name,ports,cov,data⟩ := h
  have eq := sameCorrect _ _ _ _ data
  exact ⟨sound _ _ _ _ fuel scan parse,identity,name,ports,eq,
    traces _ _ _ _ identity (both data).1 (both (both data).2).1 eq cov⟩
end SV
