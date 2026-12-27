import Composition

open HDL SV
namespace Composition

structure Candidate where
  source : Bytes
  files : List String
  tokens : Stream
  top : String
  params : Params
  parsed : Design
  left : Program
  graph : Machine
  right : Program

def Checked (b : Candidate) :=
  let d := b.parsed
  let m := expand d
  lex fuel b.source = some (b.tokens.map ascii) ∧
  (design b.top b.params).run b.tokens = some (d,[]) ∧
  distinct (d.parts.map Part.name) = true ∧
  align d = true ∧ separated d = true ∧
  m.1 = b.graph.1 ∧ m.2.1 = b.graph.2.1 ∧ m.2.2.1 = b.graph.2.2.1 ∧
  covers m.1 m.2 = true ∧ same m.2 b.graph.2 b.left b.right = true

def Verified (b : Candidate) :=
  let d := b.parsed
  let m := expand d
  Accepts (design b.top b.params) b.source b.tokens d ∧
  distinct (d.parts.map Part.name) = true ∧
  (∀ i, i ∈ d.parts → controlOf i = b.graph.1.1) ∧
  (∀ i j, i ∈ d.parts → j ∈ d.parts → i.name ≠ j.name →
    ∀ q, q ∈ privateQ i → q ∉ privateQ j) ∧
  m.1 = b.graph.1 ∧ m.2.1 = b.graph.2.1 ∧ m.2.2.1 = b.graph.2.2.1 ∧
  Equivalent m.2 b.graph.2 ∧
  ∀ q es xs, History d q es xs ↔ xs = Sequential.trace (step b.graph.1 b.right) q es

theorem verified (b : Candidate) (h : Checked b) : Verified b := by
  obtain ⟨scan,parse,ids,ctl,sep,iface,name,ps,cov,data⟩ := h
  have eq := sameCorrect _ _ _ _ data
  have rhs := SV.traces _ _ _ _ iface (both data).1 (both (both data).2).1 eq cov
  refine ⟨sound _ _ _ _ _ scan parse,ids,?_,isolated _ sep,iface,name,ps,eq,?_⟩
  · intro i m
    exact (shared b.parsed ctl i m).trans (congrArg Prod.fst iface)
  · intro q es xs
    rw [← rhs q es]
    exact traces _ _ (both data).1 cov q es xs

end Composition
