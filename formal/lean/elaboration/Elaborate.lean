import Parameters

namespace Hierarchy
structure Scope where
  env : Env
  wires : Names

def subscript (e : Env) (tokens : Text) : Option Text := do
  let (lhs,rest) := tokens.span (· != ":")
  let a ← eval e lhs
  if let ":" :: rhs := rest then
    return ["[",toString a,":",toString (← eval e rhs),"]"]
  return ["[",toString a,"]"]

-- Resolve selectors in the caller's lexical environment. All operators
-- outside selectors and all expression parentheses are preserved verbatim.
def resolve (s : Scope) : Nat → Text → Option Text
  | _, [] => some []
  | fuel+1, x :: xs => do
    if x == "[" then
      let (range,tail) ← before "]" xs
      return (← subscript s.env range) ++ (← resolve s fuel tail)
    return ((s.wires.lookup x).getD x) :: (← resolve s fuel xs)
  | _, _ => none

def rewriteIn (s : Scope) (tokens : Text) := resolve s tokens.length tokens

-- Allocate private wires in declaration order. Public names are unchanged.
def declare (e : Env) (pub : Bool) (k : Nat) : List Port → Option (Names × Text)
  | [] => some ([],[])
  | p :: ps => do
    let name := if pub then p.name else "_$h" ++ toString (k+1)
    let (pairs,rest) ← declare e pub (k+1) ps
    let shape ← rewriteIn ⟨e,[]⟩ p.size
    let direction := if pub then p.dir else "wire"
    let sep := if pub then (if ps.isEmpty then [] else [","]) else [";"]
    return ((p.name,name) :: pairs, direction :: shape ++ [name] ++ sep ++ rest)

-- Re-order named actuals into formal declaration order. Port direction
-- determines the side of the assignment occupied by the callee's wire.
def link (pins : Names) (args : Bindings) : List Port → Option Text
  | [] => some []
  | p :: ps => do
    let actual ← args.lookup p.name
    let pin ← pins.lookup p.name
    let (a,b) := if p.dir == "input" then ([pin],actual) else (actual,[pin])
    return ["assign"] ++ a ++ ["="] ++ b ++ [";"] ++ (← link pins args ps)

inductive Job where
  | text (tokens : Text)
  | scope (ctx : Scope) (body : Text)
  | action (ctx : Scope) (item : Item)
  | invoke (pub : Bool) (name : String) (params : Env) (args : Bindings)

-- A job returns a fresh-wire counter, the text emitted immediately, and
-- the ordered list of subjobs. The pending caller keeps its own scope.
abbrev Effect := Nat × Text × List Job

def instantiate (lib : Library) (k : Nat) (pub : Bool) (name : String)
    (params : Env) (args : Bindings) : Option Effect := do
  let code ← lib.lookup name
  let (defs,ports,body) ← header code
  let env ← defaults params [] defs
  let (names,decls) ← declare env pub k ports
  let enter := Job.scope ⟨env,names⟩ body
  if pub then
    if !args.isEmpty then none
    return (k, ["module",name,"("] ++ decls ++ [")",";"],[enter,.text ["endmodule"]])
  else
    guard (args.length == ports.length)
    return (k+ports.length,decls,[enter,.text (← link names args ports)])

def enterScope (k : Nat) (s : Scope) (body : Text) : Option Effect := do
  let (locals,actions) ← items body.length body
  let (names,decls) ← declare s.env false k locals
  return (k+locals.length,decls,actions.map (Job.action ⟨s.env,names ++ s.wires⟩))

def specialize (s : Scope) (name : String) (params args : Bindings) : Option Job := do
  let settings ← params.mapM fun (id,expr) => do pure (id,← eval s.env expr)
  let actuals ← args.mapM fun (id,tokens) => do pure (id,← rewriteIn s tokens)
  return .invoke false name settings actuals

def iteration (s : Scope) (spec : Loop) (i : Nat) : Job :=
  .scope ⟨(spec.variableName,i) :: s.env,s.wires⟩ spec.body

def step (lib : Library) (k : Nat) : Job → Option Effect
  | .text xs => some (k,xs,[])
  | .invoke pub name params args => instantiate lib k pub name params args
  | .scope s body => enterScope k s body
  | .action s (.statement xs) => do return (k,← rewriteIn s xs,[])
  | .action s (.branch test yes no) => do
    if ← condition s.env test then return (k,[],[.scope s yes])
    else return (k,[],[.scope s no])
  | .action s (.generate spec) => do
    return (k,[],(← unroll s.env spec).map (iteration s spec))
  | .action s (.child name params args) => do
    return (k,[],[← specialize s name params args])

def run (lib : Library) : Nat → Nat → List Job → Option Text
  | _, _, [] => some []
  | n+1, k, job :: jobs => do
    let (next,chunk,sub) ← step lib k job
    return chunk ++ (← run lib n next (sub ++ jobs))
  | 0, _, _ :: _ => none

def flatten (n : Nat) (tokens : Text) (top : String) (settings : Env) : Option Text := do
  let lib ← modules tokens.length tokens
  run lib n 0 [.invoke true top settings []]

end Hierarchy
