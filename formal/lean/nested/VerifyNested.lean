import LeafTrace
import ReadComposition

open HDL SV Composition
namespace Nested

def Checked (b : Candidate) (t : Forest) :=
  let d := b.parsed
  let m := expand d
  lex fuel b.source = some (b.tokens.map ascii) ∧
  (parse b.top b.params).run b.tokens = some ((d,t),[]) ∧
  distinct ((banks t).map Bank.path) = true ∧
  all (fun bank => decide (bank.ctrl = d.ctl)) (banks t) = true ∧
  separated (banks t) = true ∧ Mirrors t d ∧
  m.1 = b.graph.1 ∧ m.2.1 = b.graph.2.1 ∧ m.2.2.1 = b.graph.2.2.1 ∧
  covers m.1 m.2 = true ∧ same m.2 b.graph.2 b.left b.right = true

def Verified (b : Candidate) (t : Forest) :=
  let d := b.parsed
  let m := expand d
  Accepts (parse b.top b.params) b.source b.tokens (d,t) ∧
  distinct ((banks t).map Bank.path) = true ∧
  (∀ i, i ∈ banks t → i.ctrl = b.graph.1.1) ∧
  (∀ i j, i ∈ banks t → j ∈ banks t → i.path ≠ j.path →
    ∀ q, q ∈ keys i → q ∉ keys j) ∧
  Mirrors t d ∧ m.1 = b.graph.1 ∧ m.2.1 = b.graph.2.1 ∧ m.2.2.1 = b.graph.2.2.1 ∧
  Equivalent m.2 b.graph.2 ∧
  ∀ q es xs, History t d q es xs ↔ xs = Sequential.trace (step b.graph.1 b.right) q es

theorem verified (b : Candidate) (t : Forest) (h : Checked b t) : Verified b t := by
  obtain ⟨scan,syntaxOk,ids,ctl,sep,tree,iface,name,ps,cov,data⟩ := h
  have eq := sameCorrect _ _ _ _ data
  have rhs := SV.traces _ _ _ _ iface (both data).1 (both (both data).2).1 eq cov
  refine ⟨sound _ _ _ _ _ scan syntaxOk,ids,?_,isolated _ sep,tree,iface,name,ps,eq,?_⟩
  · intro i m
    have hc : i.ctrl = b.parsed.ctl := of_decide_eq_true (each ctl i m)
    exact hc.trans (congrArg Prod.fst iface)
  · intro q es xs
    rw [← rhs q es]
    exact (histories _ _ tree q es xs).trans (Composition.traces _ _ (both data).1 cov q es xs)

def Emitted (b : Candidate) (t : Forest) (m : Emission) :=
  Accepts (SV.parser (true,[]) fuel) m.raw m.tokens m.flat ∧
  m.flat.2.1 = b.graph.2.1 ∧ inputs m.flat.2 = inputs b.graph.2 ∧
  certified m.flat.2 m.program = true ∧
  Aligned b.graph.1 m.flat.1 b.right m.program ∧
  ∀ q es xs, History t b.parsed q es xs ↔ xs = Sequential.trace (step m.flat.1 m.program) q es

theorem emits (b : Candidate) (t : Forest) (m : Emission)
    (input : Verified b t) (h : OutputChecked b m) : Emitted b t m := by
  obtain ⟨scan,syntaxOk,name,ports,cert,aligned⟩ := h
  refine ⟨sound _ _ _ _ _ scan syntaxOk,name,ports,cert,aligned,?_⟩
  intro q es xs
  rw [← Sequential.traceEq _ _ (emitStep _ _ _ _ aligned) q es]
  exact input.2.2.2.2.2.2.2.2.2 q es xs

end Nested
