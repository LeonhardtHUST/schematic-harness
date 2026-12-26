import Elaborate
namespace Hierarchy

-- Operational rules for specializing a module or a named block. In
-- particular, neither branch rule has a premise about the unchosen body.
-- A child may only see actuals specialized in its caller's scope.
inductive Rule (lib : Library) : Nat → Job → Effect → Prop where
  | text {k xs} : Rule lib k (.text xs) (k,xs,[])
  | top {k name params code defs ports body env names decls} :
      lib.lookup name = some code →
      header code = some (defs,ports,body) →
      defaults params [] defs = some env →
      declare env true k ports = some (names,decls) →
      Rule lib k (.invoke true name params [])
        (k,["module",name,"("] ++ decls ++ [")",";"],[.scope ⟨env,names⟩ body,.text ["endmodule"]])
  | instanceOf {k name params args code defs ports body env names decls post} :
      lib.lookup name = some code →
      header code = some (defs,ports,body) →
      defaults params [] defs = some env →
      declare env false k ports = some (names,decls) →
      (args.length == ports.length) = true →
      link names args ports = some post →
      Rule lib k (.invoke false name params args)
        (k+ports.length,decls,[.scope ⟨env,names⟩ body,.text post])
  | block {k s body locals actions names decls} :
      items body.length body = some (locals,actions) →
      declare s.env false k locals = some (names,decls) →
      Rule lib k (.scope s body) (k+locals.length,decls,
        actions.map (Job.action ⟨s.env,names ++ s.wires⟩))
  | statement {k s tokens out} :
      rewriteIn s tokens = some out →
      Rule lib k (.action s (.statement tokens)) (k,out,[])
  | yes {k s test lhs rhs} :
      condition s.env test = some true →
      Rule lib k (.action s (.branch test lhs rhs)) (k,[],[.scope s lhs])
  | no {k s test lhs rhs} :
      condition s.env test = some false →
      Rule lib k (.action s (.branch test lhs rhs)) (k,[],[.scope s rhs])
  | loop {k s spec xs} :
      unroll s.env spec = some xs →
      Rule lib k (.action s (.generate spec))
        (k,[],xs.map fun i => Job.scope ⟨(spec.variableName,i)::s.env,s.wires⟩ spec.body)
  | child {k s name params args issued} :
      specialize s name params args = some issued →
      Rule lib k (.action s (.child name params args)) (k,[],[issued])

theorem bindStep {α β : Type} {x : Option α} {f : α → Option β} {y : β}
    (h : (x >>= f) = some y) : ∃ a, x = some a ∧ f a = some y := by
  cases x with
  | none => contradiction
  | some a => exact ⟨a,rfl,h⟩

theorem stepSound (lib : Library) (k : Nat) (job : Job) (out : Effect)
    (h : step lib k job = some out) : Rule lib k job out := by
  cases job with
  | text tokens => cases h; exact .text
  | scope s body =>
    unfold step enterScope at h
    obtain ⟨⟨locals,actions⟩,i,b⟩ := bindStep h
    obtain ⟨⟨names,decls⟩,d,r⟩ := bindStep b
    cases r
    exact .block i d
  | invoke pub name params args =>
    unfold step instantiate at h
    obtain ⟨code,m,a⟩ := bindStep h
    obtain ⟨⟨defs,ports,body⟩,p,b⟩ := bindStep a
    obtain ⟨env,v,c⟩ := bindStep b
    obtain ⟨⟨names,decls⟩,d,r⟩ := bindStep c
    cases pub
    · dsimp only at r
      cases g : (args.length == ports.length) with
      | false => rw [g] at r; contradiction
      | true =>
        rw [g] at r
        obtain ⟨_,_,post⟩ := bindStep r
        obtain ⟨xs,l,z⟩ := bindStep post
        cases z
        exact .instanceOf m p v d g l
    · cases args with
      | nil => cases r; exact .top m p v d
      | cons => contradiction
  | action s act =>
    cases act with
    | statement xs =>
      unfold step at h
      obtain ⟨_,w,r⟩ := bindStep h
      cases r
      exact .statement w
    | branch test lhs rhs =>
      unfold step at h
      obtain ⟨b,e,r⟩ := bindStep h
      cases b
      · cases r; exact .no e
      · cases r; exact .yes e
    | generate spec =>
      unfold step at h
      obtain ⟨_,u,r⟩ := bindStep h
      cases r
      exact .loop u
    | child name params args =>
      unfold step at h
      obtain ⟨_,c,r⟩ := bindStep h
      cases r
      exact .child c

theorem stepComplete {lib : Library} {k : Nat} {job : Job} {out : Effect}
    (h : Rule lib k job out) : step lib k job = some out := by
  cases h with
  | text => rfl
  | top m p v d =>
    dsimp only [step,instantiate]
    rw [m]; dsimp only [Option.bind,Bind.bind]
    rw [p]; dsimp only [Option.bind,Bind.bind]
    rw [v]; dsimp only [Option.bind,Bind.bind]
    rw [d]; rfl
  | instanceOf m p v d g l =>
    dsimp only [step,instantiate]
    rw [m]; dsimp only [Option.bind,Bind.bind]
    rw [p]; dsimp only [Option.bind,Bind.bind]
    rw [v]; dsimp only [Option.bind,Bind.bind]
    rw [d]; dsimp only [Option.bind,Bind.bind]
    rw [g,l]; rfl
  | block i d =>
    dsimp only [step,enterScope]
    rw [i]; dsimp only [Option.bind,Bind.bind]
    rw [d]; rfl
  | statement e => dsimp only [step]; rw [e]; rfl
  | yes e => dsimp only [step]; rw [e]; rfl
  | no e => dsimp only [step]; rw [e]; rfl
  | loop e => dsimp only [step]; rw [e]; rfl
  | child e => dsimp only [step]; rw [e]; rfl

inductive Expands (lib : Library) : Nat → List Job → Text → Prop where
  | done {k} : Expands lib k [] []
  | more {k k' job jobs chunk sub rest} :
      Rule lib k job (k',chunk,sub) → Expands lib k' (sub ++ jobs) rest →
      Expands lib k (job :: jobs) (chunk ++ rest)

theorem runSound (lib : Library) (fuel k : Nat) (jobs : List Job) (out : Text)
    (h : run lib fuel k jobs = some out) : Expands lib k jobs out := by
  induction fuel generalizing k jobs out with
  | zero => cases jobs with
    | nil => cases h; exact .done
    | cons => contradiction
  | succ n ih =>
    cases jobs with
    | nil => cases h; exact .done
    | cons j js =>
      rw [run] at h
      obtain ⟨⟨i,chunk,sub⟩,e,r⟩ := bindStep h
      obtain ⟨tail,t,z⟩ := bindStep r
      cases z
      exact .more (stepSound lib k j _ e) (ih i (sub ++ js) tail t)

theorem runComplete {lib : Library} {k : Nat} {jobs : List Job} {out : Text}
    (h : Expands lib k jobs out) : ∃ n, ∀ m, run lib (m+n) k jobs = some out := by
  induction h with
  | done => exact ⟨0,fun _ => by rw [run]⟩
  | @more k k' job jobs chunk sub rest r _ ih =>
    obtain ⟨n,e⟩ := ih
    refine ⟨n+1,fun m => ?_⟩
    change run lib ((m+n)+1) k (job::jobs) = _
    rw [run,stepComplete r]
    dsimp only [Option.bind,Bind.bind]
    rw [e]; rfl

-- Both source bytes and flattened tokens occur in the proposition.
-- The declarative relation has no fuel argument.
inductive Specializes (source : HDL.Bytes) (top : String) (params : Env) : Text → Prop where
  | intro {tokens lib flat} :
      HDL.Scans source (tokens.map HDL.ascii) →
      modules tokens.length tokens = some lib →
      Expands lib 0 [.invoke true top params []] flat →
      Specializes source top params flat

theorem certify (lexFuel fuel : Nat) (source : HDL.Bytes) (tokens : Text)
    (top : String) (params : Env) (flat : Text)
    (lexed : HDL.lex lexFuel source = some (tokens.map HDL.ascii))
    (checked : flatten fuel tokens top params = some flat) :
    Specializes source top params flat := by
  unfold flatten at checked
  obtain ⟨lib,h,e⟩ := bindStep checked
  exact .intro (HDL.accepted lexFuel _ _ lexed) h (runSound lib _ _ _ flat e)

theorem complete {source : HDL.Bytes} {top : String} {params : Env} {flat : Text}
    (h : Specializes source top params flat) :
    ∃ tokens : Text, ∃ k n, (∀ i, HDL.lex (i+k) source = some (tokens.map HDL.ascii)) ∧
      (∀ i, flatten (i+n) tokens top params = some flat) := by
  cases h with
  | @intro ts lib _ lexed m expanded =>
    obtain ⟨k,le⟩ := HDL.complete lexed
    obtain ⟨n,f⟩ := runComplete expanded
    refine ⟨ts,k,n,le,fun i => ?_⟩
    unfold flatten
    rw [m]
    exact f i

private theorem injectiveList {α β : Type} (f : α → β)
    (ok : ∀ x y, f x = f y → x = y) (xs ys : List α)
    (h : xs.map f = ys.map f) : xs = ys := by
  induction xs generalizing ys with
  | nil => cases ys with
    | nil => rfl
    | cons => contradiction
  | cons x xs ih =>
    cases ys with
    | nil => contradiction
    | cons y ys =>
      have e := List.cons.inj h
      rw [ok x y e.1,ih ys e.2]

private theorem charInjective (x y : Char) (h : x.toNat = y.toNat) : x = y := by
  cases x with
  | mk a _ =>
    cases y with
    | mk b _ =>
      cases a with
      | mk u =>
        cases b with
        | mk v =>
          change u.val = v.val at h
          have uv : u = v := Fin.ext h
          subst v
          rfl

private theorem asciiInjective (a b : String) (h : HDL.ascii a = HDL.ascii b) : a = b := by
  cases a with
  | mk xs => cases b with
    | mk ys => rw [injectiveList Char.toNat charInjective xs ys h]

theorem unique {source : HDL.Bytes} {top : String} {params : Env} {a b : Text}
    (ha : Specializes source top params a) (hb : Specializes source top params b) : a = b := by
  cases ha with
  | @intro xs lib _ lexed m expand =>
    cases hb with
    | @intro ys lib' _ lexed' m' expand' =>
      have eq := injectiveList HDL.ascii asciiInjective xs ys (HDL.unique lexed lexed')
      subst ys
      rw [m] at m'
      cases m'
      obtain ⟨na,ea⟩ := runComplete expand
      obtain ⟨nb,eb⟩ := runComplete expand'
      have h := ea nb
      rw [Nat.add_comm,eb] at h
      exact (Option.some.inj h).symm

end Hierarchy
