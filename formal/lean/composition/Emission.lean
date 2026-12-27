import VerifyComposition

open HDL SV
namespace Composition

-- The flat emitter is free to choose fresh internal gate and D names.
-- Match every D by its state position and every output by its public order.
def terms (p : Program) (names : Names) := names.map (build p Term.ref)

theorem values (p : Program) (s : Values) (names : Names) :
    names.map (run p s) = (terms p names).map (eval s) := by
  induction names with
  | nil => rfl
  | cons i is ih =>
    change run p s i :: is.map (run p s) =
      eval s (build p Term.ref i) :: (terms p is).map (eval s)
    rw [ih,buildEq p Term.ref s s (fun _ => rfl) i]

theorem seedKeys (s : Values) (a b : List Reg) (q : Q)
    (h : a.map Prod.fst = b.map Prod.fst) : seed s a q = seed s b q := by
  induction a generalizing b q with
  | nil =>
    cases b with
    | nil => rfl
    | cons y ys => contradiction
  | cons x xs ih =>
    cases b with
    | nil => contradiction
    | cons y ys =>
      obtain ⟨e,es⟩ := List.cons.inj h
      rw [seed,seed,e,ih ys _ es]

def Aligned (a b : Interface) (p r : Program) :=
  a.1 = b.1 ∧ a.2.2.2 = b.2.2.2 ∧
  a.2.1.map Prod.fst = b.2.1.map Prod.fst ∧
  a.2.1.map (fun x => x.2.2) = b.2.1.map (fun x => x.2.2) ∧
  terms p (drivers a) = terms r (drivers b) ∧
  terms p (observed a) = terms r (observed b)

theorem emitStep (a b : Interface) (p r : Program) (h : Aligned a b p r) (q : Q) (e : Event) :
    step a p q e = step b r q e := by
  obtain ⟨ctl,_,keys,resets,ds,ys⟩ := h
  have next : update a p q e = update b r q e := by
    unfold update
    dsimp only
    rw [ctl,resets,seedKeys _ a.2.1 b.2.1 _ keys,values p,values r,ds]
  unfold step
  dsimp only
  rw [next,seedKeys _ a.2.1 b.2.1 _ keys,values p,values r,ys]

structure Emission where
  raw : Bytes
  tokens : Stream
  flat : Machine
  program : Program

def OutputChecked (b : Candidate) (m : Emission) :=
  lex fuel m.raw = some (m.tokens.map ascii) ∧
  (SV.parser (true,[]) fuel).run m.tokens = some (m.flat,[]) ∧
  m.flat.2.1 = b.graph.2.1 ∧ inputs m.flat.2 = inputs b.graph.2 ∧
  certified m.flat.2 m.program = true ∧
  Aligned b.graph.1 m.flat.1 b.right m.program

def Emitted (b : Candidate) (m : Emission) :=
  Accepts (SV.parser (true,[]) fuel) m.raw m.tokens m.flat ∧
  m.flat.2.1 = b.graph.2.1 ∧ inputs m.flat.2 = inputs b.graph.2 ∧
  certified m.flat.2 m.program = true ∧
  Aligned b.graph.1 m.flat.1 b.right m.program ∧
  ∀ q es xs, History b.parsed q es xs ↔ xs = Sequential.trace (step m.flat.1 m.program) q es

theorem emits (b : Candidate) (m : Emission) (input : Verified b) (h : OutputChecked b m) :
    Emitted b m := by
  obtain ⟨scan,parse,name,ports,cert,aligned⟩ := h
  refine ⟨sound _ _ _ _ _ scan parse,name,ports,cert,aligned,?_⟩
  intro q es xs
  rw [← Sequential.traceEq _ _ (emitStep _ _ _ _ aligned) q es]
  exact input.2.2.2.2.2.2.2.2 q es xs
end Composition
