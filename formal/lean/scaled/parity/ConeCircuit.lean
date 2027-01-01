import ConeInputs
import ConeParity
import ConePrepared

namespace Parity
open HDL Scaled

-- Restrict the additional rule to the independent reference. The three
-- structural comparisons must still pass the ordinary circuit checker.
def one (m : Module) (p q : String → Term) (c : String × Names) :=
  if c.2.length > 17 ∧ p c.1 ≠ q c.1 ∧ same (p c.1) (q c.1) = true then
    let t := (index code c.2).1
    included code c.2 (inputs m) && (known t (p c.1) && known t (q c.1))
  else Literals.one m p q c

theorem localEq (m : Module) (p q : Program) (c : String × Names)
    (member : c.1 ∈ outputs m) (h : one m (expand p) (expand q) c = true) (s : Values) :
    run p s c.1 = run q s c.1 := by
  by_cases ok : c.2.length > 17 ∧ expand p c.1 ≠ expand q c.1 ∧
      same (expand p c.1) (expand q c.1) = true
  · rw [← expandEq,← expandEq]
    exact matched _ _ ok.2.2 s
  · rw [one,if_neg ok] at h
    exact Literals.localEq _ _ _ _ member h s

def pair (cs : Cones) (m : Module) (p q : String → Term) :=
  included code (selected cs) (outputs m) && all (one m p q) cs

theorem observations (cs : Cones) (a b : Module) (p q : Program)
    (ha : scheduled a p = true) (hb : scheduled b q = true)
    (ports : interfaceEq a b = true) (h : pair cs a (expand p) (expand q) = true) :
    SameOn cs a b := by
  obtain ⟨ins,outs,_,exA,exB,_⟩ := Scaled.observations [] a b p q ha hb ports rfl
  rw [scheduling] at ha hb
  rw [pair,inclusion] at h
  refine ⟨ins,outs,(both h).1,exA,exB,?_⟩
  intro s v w sv sw i hi
  have ia := found _ _ (each (both h).1 i hi)
  have ib := found _ _ (each (both outs).1 i ia)
  obtain ⟨c,m,rfl⟩ := selectedMember _ _ hi
  exact (uniqueOutputs _ _ ha s v sv _ ia).symm.trans
    ((localEq _ _ _ c ia (each (both h).2 c m) s).trans
      (uniqueOutputs _ _ hb s w sw _ ib))

def Evidence (b : Bundle) (r : Artifact) (cs : Cones) :=
  let a := b.2.2.1
  b.2.2.2 = some r ∧
  checkPair cs (source a) (schedule a) (order a) = true ∧
  checkPair cs b.2.1.1 b.2.1.2 (schedule a) = true ∧
  checkPair cs (source r) (schedule r) (order r) = true ∧
  pair cs (source r) (expand (schedule r)) (expand (schedule a)) = true

theorem verified (b : Bundle) (r : Artifact) (cs : Cones)
    (ready : base b = true) (ok : Evidence b r cs) : VerifiedOn b cs := by
  obtain ⟨eq,main,board,other,cross⟩ := ok
  have left := both ready
  have right := both left.2
  have shaped := both right.2
  have orderA := (both (both (both left.1).2).2).1
  refine ⟨checked cs _ left.1 main, Scaled.observations _ _ _ _ _ right.1 orderA shaped.1 board,?_⟩
  have ref := shaped.2
  rw [eq] at ref ⊢
  have readyR := (both ref).1
  have orderR := (both (both (both readyR).2).2).1
  exact ⟨checked cs _ readyR other, observations _ _ _ _ _ orderR orderA (both ref).2 cross⟩
end Parity

namespace ConeCircuit
open HDL Scaled ConeInputs
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def cones : Cones := readCones

private theorem prepared (cs : Cones) (m : Module) (p q : Program) {f g : String → Term}
    (ef : expand p = f) (eg : expand q = g) (h : Parity.pair cs m f g = true) :
    Parity.pair cs m (expand p) (expand q) = true := by
  subst f g
  exact h

private theorem comparison :
    Parity.pair cones (source spec) (expand (schedule spec)) (expand (schedule actual)) = true :=
  prepared _ _ _ _ Prepared.referenceEq Prepared.srcEq (by kernelEq)

private theorem main : checkPair cones (source actual) (schedule actual) (order actual) = true :=
  Prune.pairEq _ _ _ _ Prepared.srcEq Prepared.graphEq (by kernelEq)
private theorem board : checkPair cones frozen.2.1.1 frozen.2.1.2 (schedule actual) = true :=
  Prune.pairEq _ _ _ _ Prepared.diagramEq Prepared.srcEq (by kernelEq)
private theorem other : checkPair cones (source spec) (schedule spec) (order spec) = true :=
  Prune.pairEq _ _ _ _ Prepared.referenceEq Prepared.decodedEq (by kernelEq)

theorem evidence : Parity.Evidence frozen spec cones :=
  ⟨ConeInputs.present,main,board,other,comparison⟩

theorem correct : VerifiedOn frozen cones :=
  Parity.verified _ _ _ ConeInputs.base evidence
end ConeCircuit
