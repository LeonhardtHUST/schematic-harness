import PinLogic
import ReadSV

open HDL SV
namespace Diagram

-- The physical register stores the Q and D names and which active-low
-- controls connect to reset. Its data uses the same old-Q sample as its peers.
abbrev Cell := Reg × Bool   -- Q, D, PRE connected to reset, then CLR connected
abbrev Board := Program × List Cell × Names

def connect (r : Reg) : Cell := (r,!r.2.2)

def sample (s : Values) (rst : Bool) (c : Cell) :=
  if !rst && c.2 then false else if !rst && c.1.2.2 then true else s c.1.2.1

def physical (b : Board) (q : Q) (e : Event) :=
  let evaluate := fun state => run b.1 (seed e.2.2 (b.2.1.map Prod.fst) state)
  let next := if !e.2.1 || e.1 == some true then b.2.1.map (sample (evaluate q) e.2.1) else q
  (next,b.2.2.map (evaluate next))

theorem invert (rs : List Reg) : (rs.map connect).map Prod.fst = rs := by
  induction rs with
  | nil => rfl
  | cons r rs ih => rw [List.map,List.map,ih]; rfl

theorem clear (s : Values) (rs : List Reg) :
    (rs.map connect).map (sample s false) = rs.map (fun r => r.2.2) := by
  induction rs with
  | nil => rfl
  | cons r rs ih =>
    obtain ⟨q,d,x⟩ := r
    rw [List.map,List.map,List.map,ih]
    cases x <;> rfl

theorem rising (s : Values) (rs : List Reg) :
    (rs.map connect).map (sample s true) = (rs.map (fun r => r.2.1)).map s := by
  induction rs with
  | nil => rfl
  | cons r rs ih => rw [List.map,List.map,List.map,List.map,ih]; rfl

def control (m : Interface) := m.1.2.1 = true ∧ m.1.2.2.2.1 = false ∧ m.1.2.2.2.2 = true
def expected (m : Interface) (p : Program) : Board := (p,m.2.1.map connect,observed m)

theorem one (m : Interface) (p : Program) (h : control m) (q : Q) (e : Event) :
    physical (expected m p) q e = step m p q e := by
  obtain ⟨up,low,async⟩ := h
  obtain ⟨edge,rst,s⟩ := e
  unfold expected physical step update drivers
  dsimp only
  rw [invert,up,low,async]
  cases rst with
  | false =>
    rw [clear]
    cases edge with
    | none => rfl
    | some b => cases b <;> rfl
  | true =>
    rw [rising]
    cases edge with
    | none => rfl
    | some b => cases b <;> rfl

theorem traces (m : Interface) (p : Program) (h : control m) (q : Q) (es : List Event) :
    Sequential.trace (physical (expected m p)) q es = Sequential.trace (step m p) q es :=
  Sequential.traceEq _ _ (one _ _ h) q es

end Diagram
