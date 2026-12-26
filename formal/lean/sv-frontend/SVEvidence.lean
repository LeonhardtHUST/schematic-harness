import ReadSV

namespace SVProof
open SV HDL
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def frozen : SV.Bundle := readSVFiles
theorem scan : lex fuel (raw frozen) = some ((tokens frozen).map ascii) := rfl
theorem parse : (parser (config frozen) fuel).run (tokens frozen) = some (parsed frozen,[]) := rfl
theorem interfaceEq : (parsed frozen).1 = (graph frozen).1 := rfl
theorem moduleEq : (parsed frozen).2.1 = (graph frozen).2.1 := rfl
theorem portsEq : (parsed frozen).2.2.1 = (graph frozen).2.2.1 := rfl
theorem cover : covers (parsed frozen).1 (parsed frozen).2 = true := rfl
theorem certifiedSource : certified (parsed frozen).2 (left frozen) = true := rfl

-- Validate the schedule in separate declarations. Each reflection proof
-- needs to normalize just one of the conjuncts of HDL.certified.
def m := (graph frozen).2
def p := right frozen
theorem namesDistinct : distinct (inputs m ++ outputs m ++ m.2.2.1) = true := rfl
theorem equationsDistinct : distinct ((equations m).map Prod.fst) = true := rfl
theorem destinations : equalSet (outputs m ++ m.2.2.1) (p.map Prod.fst) = true := rfl
theorem joined {a b : Bool} (h : a = true ∧ b = true) : (a && b) = true := by
  rw [h.1,h.2]
  rfl

theorem sameSet {α : Type} [DecidableEq α] (ns : List α) : equalSet ns ns = true := by
  have contained : ∀ xs : List α, (∀ i, i ∈ xs → i ∈ ns) → subset xs ns = true := by
    intro xs allIn
    induction xs with
    | nil => rfl
    | cons x xs ih =>
      exact joined ⟨listed _ _ (allIn x (.head _)),
        ih (fun i m => allIn i (.tail _ m))⟩
  have h := contained ns (fun _ m => m)
  unfold equalSet
  rw [h]
  rfl

-- A graph already in topological order has a reflexive set proof. For
-- unordered graphs the kernel still checks both directions explicitly.
theorem equationsSet : equalSet (equations m) p = true := by
  first | exact sameSet (equations m) | rfl
-- State the induction for arbitrary prefixes so splitting the topological
-- checks never loses the previously defined wires at chunk boundaries.
theorem goodAppend (ns : Names) (a b : Program)
    (h : good ns a = true) (g : good (after ns a) b = true) :
    good ns (a ++ b) = true := by
  induction a generalizing ns with
  | nil => exact g
  | cons x xs ih =>
    obtain ⟨n,e⟩ := x
    exact joined ⟨(both h).1,joined ⟨(both (both h).2).1,
      ih (n::ns) (both (both h).2).2 g⟩⟩

def blockA := p.take 32
def blockB := (p.drop 32).take 32
def blockC := p.drop 64
def knownA := after (inputs m) blockA
def knownB := after knownA blockB
theorem orderedA : good (inputs m) blockA = true := rfl
theorem orderedB : good knownA blockB = true := rfl
theorem orderedC : good knownB blockC = true := rfl
theorem ordered : good (inputs m) p = true :=
  goodAppend (inputs m) blockA (blockB ++ blockC) orderedA
    (goodAppend knownA blockB blockC orderedB orderedC)
theorem observable : subset (outputs m) (after (inputs m) p) = true := rfl
theorem certifiedGraph : certified (graph frozen).2 (right frozen) = true := by
  change certified m p = true
  unfold certified
  rw [namesDistinct,equationsDistinct,destinations,equationsSet,ordered,observable]
  rfl

-- Keep substitution and output comparison local to a small group.
-- The final theorem checks *all* remaining names, including wider inputs.
theorem combine {α : Type} (f : α → Bool) (n : Nat) (xs : List α)
    (first : all f (xs.take n) = true) (rest : all f (xs.drop n) = true) :
    all f xs = true := by
  induction n generalizing xs with
  | zero => exact rest
  | succ n ih =>
    cases xs with
    | nil => rfl
    | cons x xs =>
      exact joined ⟨(both first).1,ih xs (both first).2 rest⟩

def matchesOutput := outputsMatch (inputs (parsed frozen).2) (left frozen) (right frozen)
def observations := outputs (parsed frozen).2
theorem first : all matchesOutput (observations.take 8) = true := rfl
theorem second : all matchesOutput ((observations.drop 8).take 8) = true := rfl
theorem third : all matchesOutput ((observations.drop 16).take 8) = true := rfl
theorem rest : all matchesOutput (observations.drop 24) = true := rfl
theorem driverAgreement :
    all (outputsMatch (inputs (parsed frozen).2) (left frozen) (right frozen))
      (outputs (parsed frozen).2) = true :=
  combine matchesOutput 8 observations first
    (combine matchesOutput 8 (observations.drop 8) second
      (combine matchesOutput 8 (observations.drop 16) third rest))

theorem equationsEq : same (parsed frozen).2 (graph frozen).2 (left frozen) (right frozen) = true := by
  have ins : inputs (parsed frozen).2 = inputs (graph frozen).2 := by unfold inputs; rw [portsEq]
  have outs : outputs (parsed frozen).2 = outputs (graph frozen).2 := by unfold outputs; rw [portsEq]
  unfold same
  rw [certifiedSource,certifiedGraph,driverAgreement,ins,outs,sameSet,sameSet]
  rfl

theorem evidence : Checked frozen :=
  ⟨scan,parse,interfaceEq,moduleEq,portsEq,cover,equationsEq⟩
end SVProof
