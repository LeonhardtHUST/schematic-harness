import ReadArtifactJSON

namespace Artifact
open HDL SV Temporal

inductive Source
  | flat (b : SV.Bundle)
  | nested (b : Composition.Candidate) (tree : Nested.Forest)

def accepted : Source → Prop
  | .flat b => SV.Verified b
  | .nested b tree => Nested.Verified b tree

def machineOf : Source → Machine
  | .flat b => SV.graph b
  | .nested b _ => b.graph

def schedule : Source → Program
  | .flat b => right b
  | .nested b _ => b.right

noncomputable def expectedRows : Source → Option (List Row)
  | .flat _ => none
  | .nested b tree => some (table tree b.parsed.top id)

def History : Source → Q → List Event → List (Q × Q) → Prop
  | .flat b,q,es,xs => xs = Sequential.trace (step (parsed b).1 (left b)) q es
  | .nested b tree,q,es,xs => Nested.History tree b.parsed q es xs

theorem histories (s : Source) (h : accepted s) (q es xs) :
    History s q es xs ↔ xs = Sequential.trace (step (machineOf s).1 (schedule s)) q es := by
  cases s with
  | flat b =>
    change Verified b at h
    change xs = Sequential.trace (step (parsed b).1 (left b)) q es ↔
      xs = Sequential.trace (step (graph b).1 (right b)) q es
    rw [h.2.2.2.2.2 q es]
  | nested b t =>
    change Nested.Verified b t at h
    exact h.2.2.2.2.2.2.2.2.2 q es xs

-- The pin extractor does not retain parameter declarations. Erase just
-- those declarations, keeping the specialized widths, controls and logic.
def physicalGraph (m : Machine) : Machine :=
  ((m.1.1,m.1.2.1,[],m.1.2.2.2),m.2)

def Wiring (s : Source) (b : Diagram.Candidate) : Prop :=
  Diagram.Verified b ∧ b.graph = physicalGraph (machineOf s) ∧ b.order = schedule s

def Linked (s : Source) (b : Diagram.Candidate) : Prop :=
  Wiring s b ∧ ∃ board, Diagram.extract b = some board ∧
    ∀ q es xs, History s q es xs ↔ xs = Sequential.trace (Diagram.physical board) q es

theorem traces (s : Source) (b : Diagram.Candidate) (hs : accepted s) (h : Wiring s b) :
    Linked s b := by
  refine ⟨h,?_⟩
  obtain ⟨⟨_,_,_,board,pins,_,eq⟩,graphEq,progEq⟩ := h
  refine ⟨board,pins,?_⟩
  intro q es xs
  rw [eq,graphEq,progEq]
  exact histories s hs q es xs

def optional (p : α → Prop) : Option α → Prop
  | none => True
  | some a => p a

def optionalRead (read : Value → Option α) : Option Raw → Option α → Prop
  | some raw, some x => Describes read raw x
  | none, none => True
  | _,_ => False

def parsedOK (r : Reading) :=
  tokens r.1 = some r.2.1 ∧ finish grammar r.2.1 = some r.2.2

theorem projected {α : Type} (read : Value → Option α) (f : Option Reading) (x : Option α)
    (parse : optional parsedOK f)
    (select : (f.map (fun r => read r.2.2)) = x.map some) :
    optionalRead read (f.map Prod.fst) x := by
  cases f with
  | none =>
    cases x with
    | none => exact True.intro
    | some => contradiction
  | some r =>
    cases x with
    | none => contradiction
    | some a =>
      change parsedOK r at parse
      exact ⟨r.2.1,r.2.2,parse.1,(Temporal.done _ _ _).mp parse.2,Option.some.inj select⟩

def Verified (s : Source) (b : Option Diagram.Candidate)
    (ir params : Raw) (instances diagram : Option Raw) : Prop :=
  accepted s ∧ Temporal.Decodes ir params true (machineOf s) ∧
  optionalRead rows instances (expectedRows s) ∧
  optionalRead sheet diagram (b.map Diagram.Candidate.sheet) ∧ optional (Linked s) b

theorem verified (s : Source) (b : Option Diagram.Candidate) (ir params : Raw)
    (instances diagram : Option Raw) (hs : accepted s)
    (hd : Temporal.Decodes ir params true (machineOf s))
    (ht : optionalRead rows instances (expectedRows s))
    (hp : optionalRead sheet diagram (b.map Diagram.Candidate.sheet))
    (hw : optional (Wiring s) b) : Verified s b ir params instances diagram := by
  refine ⟨hs,hd,ht,hp,?_⟩
  cases b with
  | none => exact True.intro
  | some board => exact traces s board hs hw

end Artifact
