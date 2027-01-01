import ParseStep
import NestedLookup
import ArtifactChunks
import ReadTemporal

open HDL SV Composition Nested
namespace NestedProof
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- The descent callback may be replaced pointwise. Function extensionality
-- is unnecessary, even when an instance omits parameter overrides.
private theorem pass {α β : Type} {p : Grammar α} {f g : α → Grammar β} {ts : Stream}
    (h : ∀ a s, (f a).run s = (g a).run s) :
    (p >>= f).run ts = (p >>= g).run ts := by
  change (p.run ts).bind (fun a => (f a.1).run a.2) =
    (p.run ts).bind (fun a => (g a.1).run a.2)
  cases p.run ts with
  | none => rfl
  | some a => exact h _ _

private theorem replaceStep {α β : Type} {p q : Grammar α} {f : α → Grammar β}
    {ts : Stream} (h : p.run ts = q.run ts) :
    (p >>= f).run ts = (q >>= f).run ts := by
  change (p.run ts).bind (fun a => (f a.1).run a.2) =
    (q.run ts).bind (fun a => (f a.1).run a.2)
  rw [h]

private theorem congrChildren {defs : Definitions} {ps : Params} {ds : List Decl}
    {f g : Descend} (h : ∀ m p ts, f m p ts = g m p ts) (n : Nat) (s : Stream) :
    (Nested.children defs ps ds f n).run s = (Nested.children defs ps ds g n).run s := by
  induction n generalizing s with
  | zero => rfl
  | succ n ih =>
    rw [Nested.children,Nested.children]
    apply pass
    intro m _
    apply pass
    intro override _
    cases override <;> dsimp only
    case' true => apply pass; intro _ _
    all_goals
      iterate 6
        apply pass
        intro _ _
      rw [h]
      apply pass
      intro result _
      obtain ⟨machine,inner⟩ := result
      dsimp only
      iterate 3
        apply pass
        intro _ _
      apply pass
      intro stop _
      cases stop
      · apply replaceStep
        exact ih _
      · rfl

-- One checked specialization can serve any number of siblings. Compare
-- the complete argument tuple, including source tokens, before reuse.
private def reuse (f : Descend) (m : String) (p : Params) (ts : Stream) (v : Machine × Forest) : Descend :=
  fun m' p' ts' => if (m',p',ts') = (m,p,ts) then some v else f m' p' ts'

private theorem cached {defs : Definitions} {ps : Params} {ds : List Decl} {f : Descend}
    {n : Nat} {s : Stream} {y : Option (Forest × Stream)}
    (m : String) (p : Params) (ts : Stream) (v : Machine × Forest)
    (seed : f m p ts = some v)
    (check : (Nested.children defs ps ds (reuse f m p ts v) n).run s = y) :
    (Nested.children defs ps ds f n).run s = y := by
  apply Eq.trans _ check
  apply congrChildren
  intro a b c
  unfold reuse
  by_cases h : (a,b,c) = (m,p,ts)
  · rw [if_pos h]
    obtain ⟨rfl,hbc⟩ := Prod.mk.inj h
    obtain ⟨rfl,rfl⟩ := Prod.mk.inj hbc
    exact seed
  · rw [if_neg h]

private def structural : Forest → Option (Part × Forest)
  | .nil => none
  | .leaf _ r => structural r
  | .branch i inner _ => some (i,inner)

-- Choose one path per specialization. The original grammar still
-- consumes every sibling, including children with other overrides.
private def path : Nat → Definitions → Forest → List (Design × Machine × Forest)
  | 0, _, _ => []
  | k+1, available, t => Id.run do
    let some (i,tree) := structural t | return []
    let child := i.body.2.1
    let some ts := findName available child | return []
    let some ((x,_),[]) := (Nested.shell available (k+1) child i.body.1.2.2.1).run ts
      | return []
    return (x,i.body,tree) :: path k (available.filter (fun p => p.1 != child)) tree

-- Supply one candidate body per path. ParseStep.checked replays the grammar
-- and the complete register cut against the original tokens at that leaf.
private abbrev Route := Nat × List (Design × Machine × Forest) × ParseStep.Body

private def route (defs : Definitions) (root : Forest)
    (xs : List (Design × Machine × Forest)) : Route :=
  let tree := (xs.getLast?.map fun x => x.2.2).getD root
  let hint : Option ParseStep.Body := do
    let .leaf i _ := tree | none
    let ts ← findName defs i.body.2.1
    let some (x,[]) := (ParseStep.body (true,i.body.1.2.2.1) fuel).run ts | none
    return x
  (xs.length,xs,hint.getD default)

set_option synthInstance.maxSize 20000
open Lean in
elab "wideCandidate" : term => do
  let bytes ← IO.FS.readBinFile "source.sv"
  let hints ← IO.FS.readFile "hints.json"
  let ir ← IO.FS.readFile "sequential.json"
  let ps ← IO.FS.readFile "parameters.json"
  let paths ← IO.FS.readFile "instances.json"
  let .ok (b,t) := Nested.load (bytes.data.toList.map UInt8.toNat) hints ir ps paths
    | throwError "Cannot decode hierarchy"
  let some (defs,[]) := (sections 129).run b.tokens | throwError "Invalid module sections"
  let available := defs.filter (fun p => p.1 != b.top)
  let xs := path 15 available t
  let mut ys := []
  if let some (_,child,_) := xs.head? then
    let name := child.2.1
    -- A defaulted instance calls descend with [] even when its resolved
    -- parameters equal those of an explicit sibling. The source tokens
    -- only select a candidate. Both calls are checked by cached below.
    let top := (findName defs b.top).getD []
    if !child.1.2.2.1.isEmpty && (top.zip (top.drop 1)).any (fun pair =>
        pair.1 == name && (parts t).any (fun i => i.body.2.1 == name && i.name == pair.2)) then
      if let some ts := findName available name then
        if let some ((other,tree),[]) := (Nested.shell available 15 name []).run ts then
          ys := (other,expand other,tree) :: path 14 (available.filter (fun p => p.1 != name)) tree
  return toExpr ((b,t),defs,expand b.parsed,route defs t xs,route defs t ys)

-- All hints are checked below. The final audit independently reloads
-- the candidate and instance tree through the original reader.
private def bundle :
    (Candidate × Forest) × Nested.Definitions × Machine × Route × Route := wideCandidate
def files := bundle.1
def frozen := files.1
def t := files.2
def d := frozen.parsed
private def defs := bundle.2.1
def m := bundle.2.2.1
private def primary := bundle.2.2.2.1
private def alternate := bundle.2.2.2.2
private def levels := primary.1
private def extra := alternate.1

theorem scan : lex fuel frozen.source = some (frozen.tokens.map ascii) := by temporalEq

/-- Freeze the result of one grammar step without trusting a decoder. -/
private theorem consumed {α β : Type} {p : Grammar α} {q : α → Grammar β}
    {s : Stream} {target : Option (β × Stream)} (v : α) (rest : Stream)
    (first : p.run s = some (v,rest)) (second : (q v).run rest = target) :
    (p >>= q).run s = target := by
  change (p.run s).bind (fun a => (q a.1).run a.2) = _
  rw [first]
  exact second

private theorem advance {α β : Type} [Inhabited α] {p : Grammar α} {q : α → Grammar β}
    {s : Stream} {target : Option (β × Stream)}
    (first : (p.run s).isSome = true)
    (second : let r := (p.run s).getD (default,[])
              (q r.1).run r.2 = target) :
    (p >>= q).run s = target := by
  apply consumed _ _ _ second
  cases e : p.run s with
  | none => rw [e] at first; contradiction
  | some a => rfl

private theorem requireValue {α β : Type} {p : Option α} {q : α → Grammar β}
    {s : Stream} {target : Option (β × Stream)} (v : α)
    (first : p = some v) (second : (q v).run s = target) :
    (need p >>= q).run s = target := by
  rw [first]
  exact second

private def first : Forest → Machine × Forest
  | .nil => (frozen.graph,.nil)
  | .leaf i _ => (i.body,.nil)
  | .branch i inner _ => (i.body,inner)

private def layer (i : Nat) := (primary.2.1.get? i).getD (d,m,t)
private def other (i : Nat) := (alternate.2.1.get? i).getD (d,m,t)
private def headPart (t : Forest) : Part :=
  (parts t).head?.getD ⟨"",[],[],frozen.graph⟩

private def descend (available : Definitions) (k : Nat) : Descend :=
  fun mod ps ts =>
    (if ts.contains "always_ff" then do
        let some (child,[]) := (SV.parser (true,ps) fuel).run ts | none
        pure (child,.nil)
      else do
        let some ((nested,tree),[]) := (Nested.shell available k mod ps).run ts | none
        pure (expand nested,tree))

private theorem staged {a : Definitions} {k : Nat} {mod : String} {ps : Params} {ts : Stream}
    (x : Design) (v : Machine × Forest)
    (tag : ts.contains "always_ff" = false)
    (checked : (Nested.shell a k mod ps).run ts = some ((x,v.2),[]))
    (mapped : NestedFast.machine x = v.1) :
    descend a k mod ps ts = some v := by
  unfold descend
  rw [tag,if_neg (by decide),checked]
  dsimp only
  rw [NestedFast.expandEq,mapped]
  rfl

private theorem leaf {a : Definitions} {k : Nat} {mod : String} {ps : Params} {ts : Stream}
    {v : Machine × Forest}
    (tag : ts.contains "always_ff" = true)
    (empty : v.2 = .nil)
    (checked : (SV.parser (true,ps) fuel).run ts = some (v.1,[])) :
    descend a k mod ps ts = some v := by
  unfold descend
  rw [tag,if_pos rfl,checked]
  dsimp only
  rw [← empty]
  rfl

private theorem ensured {α : Type} {b : Bool} {f : Unit → Grammar α}
    {s : Stream} {goal : Option (α × Stream)}
    (ok : b = true) (done : (f ()).run s = goal) :
    (ensure b >>= f).run s = goal := by
  rw [ok]; exact done

private theorem valid {a b : Bool} (x : a = true) (y : b = true) : (a && b) = true := by
  rw [x,y]; rfl

-- After the body, check the complete port map and disjoint state sets.
-- Only the recursive descent on the chosen specialization remains.
macro "openShell " defs:term "," depth:term "," forest:term "," seed:term : tactic =>
  `(tactic| (
    rw [Nested.shell]
    iterate 8
      apply advance
      · temporalEq
    apply consumed $forest []
    rotate_left
    · apply requireValue (headPart $forest)
      · artifactEq
      dsimp only
      rw [← NestedFast.dataEq,← NestedFast.partsEq]
      apply ensured
      -- Select the outer uniqueness tests. Rewriting the entire expression
      -- can select a nested test in an earlier parser step instead.
      · iterate 5 apply valid
        · exact (Scaled.dedup _).symm.trans (by artifactEq)
        · exact (Scaled.dedup _).symm.trans (by artifactEq)
        all_goals artifactEq
      artifactEq
    refine Eq.trans (congrChildren (g := descend $defs $depth) ?_ _ _) ?_
    · intro m ps ts; rfl
    apply cached ($seed).1.2.1 ($seed).1.1.2.2.1
      ((findName $defs ($seed).1.2.1).getD []) $seed
    rotate_left))

-- Follow the witnesses only while a structural child is available.
-- Every use of a child is justified by staged, including its expansion.
open Lean Elab Tactic in
private def checkPath (start count : Nat) (head table forest witness : TSyntax `term)
    (initial : TacticM Unit) : TacticM Unit := do
  let mut defs := table
  let mut tree := forest
  for i in [start:count+1] do
    let n := Syntax.mkNumLit (toString i)
    let k := Syntax.mkNumLit (toString (15-i))
    if count == i then
      evalTactic (← `(tactic| openShell $defs, $k, $tree, (first $tree)))
      evalTactic (← `(tactic| (· artifactEq)))
      evalTactic (← `(tactic| (
        apply leaf
        · artifactEq
        · artifactEq
        apply ParseStep.checked (d := $witness)
        · artifactEq
        checkCut (first $tree).1)))
      return
    let seed ← `(($head $n).2)
    evalTactic (← `(tactic| openShell $defs, $k, $tree, $seed))
    if i == 0 then focusAndDone initial else evalTactic (← `(tactic| (· artifactEq)))
    evalTactic (← `(tactic| (apply staged ($head $n).1; · artifactEq)))
    evalTactic (← `(tactic| (rotate_left; · artifactEq)))
    defs ← `(($defs).filter (fun p => p.1 != ($seed).1.2.1))
    tree ← `(($seed).2)

open Lean Elab Tactic in
elab "walkShell" : tactic => do
  let some count ← Meta.getNatValue? (← Meta.whnf (mkConst ``levels))
    | throwError "Missing specialization count"
  let some more ← Meta.getNatValue? (← Meta.whnf (mkConst ``extra))
    | throwError "Missing default count"
  let defs ← `(defs.filter (fun p => p.1 != frozen.top))
  let ordinary : TacticM Unit := do evalTactic (← `(tactic| artifactEq))
  checkPath 0 count (← `(layer)) defs (← `(t)) (← `(primary.2.2)) do
    -- At the root we can reuse an explicitly parameterized child and
    -- its default sibling. Each requires its own checked derivation.
    if more == 0 then ordinary else
      let seed ← `((other 0).2)
      evalTactic (← `(tactic| (
        apply cached ($seed).1.2.1 [] ((findName $defs ($seed).1.2.1).getD []) $seed
        rotate_left
        · artifactEq
        rw [reuse, if_neg]
        rotate_left
        · exact of_decide_eq_true (by artifactEq)
        apply staged (other 0).1
        · artifactEq
        rotate_left
        · artifactEq)))
      let down ← `(($defs).filter (fun p => p.1 != ($seed).1.2.1))
      checkPath 1 more (← `(other)) down (← `(($seed).2)) (← `(alternate.2.2)) ordinary

theorem parse : (Nested.parse frozen.top frozen.params).run frozen.tokens = some ((d,t),[]) := by
  -- Validate module boundaries once, then the top-level declarations.
  unfold Nested.parse
  apply consumed defs []
  · temporalEq
  iterate 2
    apply advance
    · temporalEq
  apply requireValue ((d,t),[])
  · walkShell
  artifactEq

end NestedProof
