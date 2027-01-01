import ArtifactChunks
import ReadSV
import ConeLookup
import ConeTheory
open HDL SV

namespace ParseStep
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- Delay the register cut until the entire body has a checked parse.
-- split proves that this staged grammar gives the original answer on
-- every stream, including a malformed or partially consumed body.
abbrev Body := String × Params × List Decl × List Decl × Control × Program × Program × Program
def separate (vector : Bool) (x : Body) :=
  let (name,ps,ports,ws,ctl,assigns,init,next) := x
  cut vector name ps ports ws ctl assigns init next

def body (cfg : Override) (n : Nat) : Grammar Body := do
  want "module"
  let name ← svName
  let ps ← header cfg
  want "("
  let ports ← portList cfg.1 ps n none
  want ")"
  want ";"
  let ws ← locals cfg.1 ps n none
  let decls := ports ++ ws
  let names := decls.bind flat
  ensure (ConeLookup.uniq (ps.map Prod.fst ++ decls.map Prod.fst) && ConeLookup.uniq names &&
    (!cfg.1 || !decls.any (fun d => (ascii d.1).take 6 == ascii "__reg_")))
  let scope := (ps,decls)
  let assigns ← comb (assignment cfg.1 scope true n) names n n
  let (ctl,outer) ← control ports
  let writes := block (assignment cfg.1 scope false n) n
  let init ← writes
  want "else"
  let next ← writes
  if outer then want "end"
  want "endmodule"
  pure (name,ps,ports,ws,ctl,assigns,init,next)

def later (k : γ → Option β) (v : Option (γ × Stream)) : Option (β × Stream) := do
  let (a,r) ← v
  pure (← k a,r)

theorem push {p : Grammar α} {f : α → Grammar β} {g : α → Grammar γ} {k : γ → Option β}
    {ts : Stream} (h : ∀ a r, (f a).run r = later k ((g a).run r)) :
    (p >>= f).run ts = later k ((p >>= g).run ts) := by
  change (p.run ts).bind (fun (x,r) => (f x).run r) =
    later k ((p.run ts).bind (fun (x,r) => (g x).run r))
  cases p.run ts with
  | none => rfl
  | some x => exact h x.1 x.2

theorem last (k : γ → Option β) (a : γ) (r : Stream) :
    (need (k a)).run r = later k (some (a,r)) := by
  unfold later
  dsimp only [bind, Option.bind]
  cases k a <;> rfl

theorem split (cfg : Override) (n : Nat) (s : Stream) :
    (parser cfg n).run s = later (separate cfg.1) ((body cfg n).run s) := by
  unfold parser body
  iterate 8
    apply push
    intro _ _
  dsimp only [ConeLookup.uniq]
  rw [Scaled.dedup,Scaled.dedup]
  iterate 2
    apply push
    intro _ _
  apply push
  intro ctl r
  obtain ⟨ctl,outer⟩ := ctl
  iterate 3
    apply push
    intro _ _
  cases outer <;> dsimp only
  all_goals
    repeat
      apply push
      intro _ _
    apply last

theorem checked {cfg : Override} {n : Nat} {s : Stream} {d : Body} {m : Machine}
    (a : (body cfg n).run s = some (d,[])) (b : separate cfg.1 d = some m) :
    (parser cfg n).run s = some (m,[]) := by
  rw [split,a,later]
  dsimp only [Bind.bind,Option.bind]
  rw [b]
  rfl

private theorem sameOption {α β : Type} {x : Option α} {f g : α → Option β}
    (h : ∀ i, f i = g i) : (x >>= f) = (x >>= g) := by
  cases x with
  | none => rfl
  | some i => exact h i

-- Fresh-name allocation uses the same first free suffix as SV.fresh.
def reserve (ns : Names) : Nat → Nat → Option (String × Nat)
  | 0, _ => none
  | n+1, i =>
    let id := "_seq" ++ toString i
    if Scaled.present id (Scaled.code id) (Scaled.index Scaled.code ns).1 then reserve ns n (i+1)
    else some (id,i+1)

theorem reserveEq (ns : Names) (n i : Nat) : reserve ns n i = fresh ns n i := by
  induction n generalizing i with
  | zero => rfl
  | succ n ih =>
    rw [reserve,fresh]
    dsimp only
    rw [Scaled.indexed _ _ _,ih]

private theorem different (i x : String) (h : i ≠ x) : (i == x) = false := by
  cases e : i == x with
  | false => rfl
  | true => exact False.elim (h ((beq_iff_eq _ _).mp e))

-- The first assignment with the full name wins, even if two names share
-- a bucket. A missing reset yields a reference, which cannot pass the bit test.
private def resetTerm (p : Program) (i : String) : Term :=
  Scaled.resolve (Scaled.index (fun x : Net => Scaled.code x.1) p).1 i

private theorem resetEq (p : Program) (i : String) :
    resetTerm p i = (findName p i).getD (.ref i) := by
  induction p with
  | nil => exact Scaled.emptyRef _ _ _
  | cons x xs ih =>
    obtain ⟨a,e⟩ := x
    rw [resetTerm,Scaled.index,Scaled.resolve,findName,List.find?]
    dsimp only
    by_cases h : i = a
    · subst a
      rw [Scaled.store, (beq_iff_eq i i).mpr rfl]
      rfl
    · rw [Scaled.preserve _ _ _ _ _ _ h,different a i (fun h' => h h'.symm)]
      exact ih

def indexedRegs (vector : Bool) (names : Names) (init : Program) :
    List (String × Bool) → Nat → Nat → Option (List Reg)
  | [], _, _ => some []
  | (target,out) :: rest, i, j => do
    let .bit v := resetTerm init target | none
    let (q,next) ← if !out then some (target,j)
      else if vector then some ("__reg_" ++ toString i,j)
      else reserve names (names.length+1) j
    let (d,k) ← reserve names (names.length+1) next
    return (q,d,v) :: (← indexedRegs vector names init rest (i+1) k)

theorem regsEq (v : Bool) (ns : Names) (init : Program) (targets : List (String × Bool)) (i j : Nat) :
    indexedRegs v ns init targets i j = registerList v ns init targets i j := by
  induction targets generalizing i j with
  | nil => rfl
  | cons p rest ih =>
    obtain ⟨target,out⟩ := p
    rw [registerList,indexedRegs,resetEq]
    cases findName init target with
    | none => rfl
    | some e =>
      cases e <;> try rfl
      dsimp only
      rw [reserveEq]
      cases out <;> cases v
      all_goals
        apply sameOption
        intro a
        rw [reserveEq]
        apply sameOption
        intro b
        rw [ih]

theorem readsAll (ns : Names) (p : Program) :
    all (fun x => Scaled.known (Scaled.index Scaled.code ns).1 x.2) p =
      all (fun x => reads ns x.2) p := by
  induction p with
  | nil => rfl
  | cons x xs ih =>
    rw [all,all,ih,Scaled.dependencies _ _ (Scaled.indexed _ ns) x.2]

theorem look (ps : Pins.Pairs) (i : String) : ConeLookup.get ps i = findName ps i := by
  rw [ConeLookup.getEq]
  induction ps with
  | nil => rfl
  | cons p ps ih =>
    obtain ⟨x,y⟩ := p
    rw [List.lookup,findName,List.find?]
    dsimp only
    by_cases e : i = x
    · subst i
      cases x == x <;> first | rfl | exact ih
    · rw [different i x e,different x i (fun z => e z.symm)]
      exact ih

def mapped (ps : Pins.Pairs) : Term → Term
  | .ref id => .ref ((ConeLookup.get ps id).getD id)
  | .bit b => .bit b
  | .inv a => .inv (mapped ps a)
  | .bin k a b => .bin k (mapped ps a) (mapped ps b)
  | .mux a b c => .mux (mapped ps a) (mapped ps b) (mapped ps c)

theorem renamed (ps : Pins.Pairs) (t : Term) : mapped ps t = SV.rename ps t := by
  induction t with
  | bit => rfl
  | ref => rw [mapped,SV.rename,look]
  | inv _ ih => rw [mapped,SV.rename,ih]
  | bin _ _ _ ih jh => rw [mapped,SV.rename,ih,jh]
  | mux _ _ _ ih jh kh => rw [mapped,SV.rename,ih,jh,kh]

theorem assignments (ds qs : Pins.Pairs) (p : Program) :
    p.map (fun x => ((ConeLookup.get ds x.1).getD x.1,mapped qs x.2)) =
    p.map (fun x => ((findName ds x.1).getD x.1,SV.rename qs x.2)) := by
  induction p with
  | nil => rfl
  | cons x xs ih => rw [List.map,List.map,look,renamed,ih]

private theorem bindList {α β : Type} {f g : α → List β} {xs : List α}
    (h : ∀ i, f i = g i) : xs.bind f = xs.bind g := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    change f x ++ xs.bind f = g x ++ xs.bind g
    rw [h,ih]

theorem ports (ctl : Control) (ds qs : Pins.Pairs) (decls : List Decl) :
    (decls.bind fun d => (flat d).bind fun b =>
      if b == ctl.1 || b == ctl.2.2.1 then [] else
      match ConeLookup.get qs b, ConeLookup.get ds b with
      | some q, some x => (if d.2.1.isSome then [(b,d.2.1.getD false)] else []) ++ [(q,false),(x,true)]
      | _, _ => if d.2.1.isSome then [(b,d.2.1.getD false)] else []) =
    (decls.bind fun d => (flat d).bind fun b =>
      if b == ctl.1 || b == ctl.2.2.1 then [] else
      match findName qs b, findName ds b with
      | some q, some x => (if d.2.1.isSome then [(b,d.2.1.getD false)] else []) ++ [(q,false),(x,true)]
      | _, _ => if d.2.1.isSome then [(b,d.2.1.getD false)] else []) := by
  apply bindList
  intro d
  apply bindList
  intro b
  rw [look,look]

theorem via {α β : Type} {x : Option α} {k : α → Option β} {t : Option β}
    (w : α) (h : x = some w) (next : k w = t) : (x >>= k) = t := by
  rw [h]; exact next

theorem passed {α : Type} {b : Bool} {x y : Option α} (h : b = false) (next : x = y) :
    (if b then none else x) = y := by rw [h]; exact next

theorem pair {α β : Type} {x : α} {y : β} {z : α × β} (a : x = z.1) (b : y = z.2) :
    (x,y) = z := by rw [a,b]

-- Use one checked register cut for standalone modules and hierarchy leaves.
macro "checkCut " m:term : tactic =>
  `(tactic| (
    unfold separate
    dsimp only
    rw [cut]
    dsimp only
    rw [← Scaled.dedup,← Scaled.dedup,← Scaled.sets Scaled.code,← Scaled.sets Scaled.code]
    apply passed
    · artifactEq
    rw [← Scaled.sets Scaled.code]
    apply passed
    · artifactEq
    apply via ($m).1.2.1
    · rw [← regsEq]
      artifactEq
    apply passed
    · rw [← readsAll]
      artifactEq
    apply congrArg some
    apply pair
    · artifactEq
    apply pair
    · artifactEq
    apply pair
    · apply Eq.trans (ParseStep.ports _ _ _ _).symm
      artifactEq
    apply pair
    · artifactEq
    rw [← assignments]
    artifactEq))

end ParseStep
