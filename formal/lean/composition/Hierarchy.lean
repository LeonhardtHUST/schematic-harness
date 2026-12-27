import SVTrace

open HDL SV
namespace Composition

abbrev Bindings := List (String × String)

structure Part where
  name : String
  connections : Bindings
  signals : Bindings
  body : Machine

structure Design where
  top : String
  params : Params
  ports : List Decl
  wires : List Decl
  ctl : Control
  parts : List Part

def localName (id x : String) := id ++ "__" ++ x

def resolve (i : Part) (x : String) :=
  (findName i.signals x).getD (localName i.name x)

def controlOf (i : Part) : Control :=
  let (clk,rising,rst,active,async) := i.body.1.1
  (resolve i clk,rising,resolve i rst,active,async)

def align (d : Design) := all (fun i => decide (controlOf i = d.ctl)) d.parts

theorem shared (d : Design) (h : align d = true) (i : Part) (m : i ∈ d.parts) :
    controlOf i = d.ctl :=
  of_decide_eq_true (each h i m)

def stateGroups (i : Part) : List Group :=
  i.body.1.2.2.2.2.1.map fun g => group (localName i.name g.1.1,none,g.1.2.2)

def reg (i : Part) (r : Reg) : Reg :=
  (resolve i r.1,resolve i r.2.1,r.2.2)

def registers : List Part → List Reg
  | [] => []
  | i :: is => i.body.1.2.1.map (reg i) ++ registers is

def relabel (f : String → String) : Term → Term
  | .ref n => .ref (f n)
  | .bit b => .bit b
  | .inv t => .inv (relabel f t)
  | .bin k a b => .bin k (relabel f a) (relabel f b)
  | .mux a b c => .mux (relabel f a) (relabel f b) (relabel f c)

def liftNet (i : Part) (n : Net) : Net := (resolve i n.1,relabel (resolve i) n.2)

def driversOf : List Part → Program
  | [] => []
  | i :: is => (equations i.body.2).map (liftNet i) ++ driversOf is

def shape (d : Design) : Shape :=
  (d.params,d.ports.map group,d.parts.bind stateGroups,d.ports.bind flat)

def expand (d : Design) : Machine :=
  let regs := registers d.parts
  let ps := (d.ports.filter fun p => p.1 != d.ctl.1 && p.1 != d.ctl.2.2.1).bind fun p =>
    (flat p).map (fun x => (x,p.2.1.getD false))
  let cuts := regs.bind fun r => [(r.1,false),(r.2.1,true)]
  let ws := d.wires.bind flat ++ d.parts.bind fun i => i.body.2.2.2.1.map (resolve i)
  ((d.ctl,regs,shape d), d.top,ps ++ cuts,ws,driversOf d.parts)

-- Parse module boundaries before choosing the top. All definitions are
-- subsequently parsed in full, with the overrides from each instance.
def bodyTokens : Nat → Grammar Stream
  | 0 => reject
  | k+1 => do
    let t ← satisfy (· != "module")
    if t == "endmodule" then pure [t] else pure (t :: (← bodyTokens k))

def sections : Nat → Grammar (List (String × Stream))
  | 0 => reject
  | k+1 => do
    if (← look) == "" then pure [] else
      want "module"
      let m ← svName
      let ts ← bodyTokens fuel
      pure ((m,"module" :: m :: ts) :: (← sections k))

def bindings (p : Grammar α) : Nat → Grammar (List (String × α))
  | 0 => reject
  | n+1 => do
    want "."
    let id ← svName
    want "("
    let x ← p
    want ")"
    let xs ← if ← optionalToken "," then bindings p n else do want ")"; pure []
    ensure (findName xs id).isNone
    pure ((id,x) :: xs)

def attach (decls : List Decl) (conns : Bindings) (ctl : Control) (port : Group) :
    Grammar Bindings := do
  let name := port.1.1
  let signal ← need (findName conns name)
  let (dir,range) ← need (findName decls signal)
  let actual := flat (signal,dir,range)
  ensure (actual.length == port.2.length)
  if name == ctl.1 || name == ctl.2.2.1 then
    ensure (dir == some false && range.isNone)
  if port.1.2.1 == some true then ensure (dir != some false)
  pure ((port.2.map Prod.snd).zip actual)

def part (defs : List (String × Stream)) (ps : Params) (decls : List Decl) : Grammar Part := do
  let m ← svName
  let os ← if ← optionalToken "#" then do
      want "("
      bindings (size ps) 128
    else pure []
  let name ← svName
  want "("
  let conns ← bindings svName fuel
  want ";"
  let ts ← need (findName defs m)
  let (child,rest) ← need ((SV.parser (true,os) fuel).run ts)
  ensure (rest.isEmpty && child.2.1 == m)
  let ports := child.1.2.2.2.1
  ensure (conns.length == ports.length)
  let nets ← ports.mapM (attach decls conns child.1.1)
  let qs := child.1.2.1.map Prod.fst
  let targets := child.1.2.2.2.2.1.bind fun g => g.2.map fun b => localName name b.2
  ensure (qs.length == targets.length)
  pure ⟨name,conns,(qs.zip targets) ++ nets.join,child⟩

def children (p : Grammar Part) : Nat → Grammar (List Part)
  | 0 => reject
  | k+1 => do
    let i ← p
    if ← optionalToken "endmodule" then pure [i]
    else pure (i :: (← children p k))

def dataOnly (ctl : Control) (i : Part) :=
  (inputs i.body.2 ++ outputs i.body.2).all fun x =>
    resolve i x != ctl.1 && resolve i x != ctl.2.2.1

def shell (defs : List (String × Stream)) (top : String) (over : Params) : Grammar Design := do
  want "module"
  want top
  let ps ← header (true,over)
  want "("
  let ports ← portList true ps fuel none
  want ")"
  want ";"
  let ws ← locals true ps fuel none
  let decls := ports ++ ws
  let parts ← children (part defs ps decls) 128
  let i ← need parts.head?
  let ctl := controlOf i
  let d : Design := ⟨top,ps,ports,ws,ctl,parts⟩
  ensure (distinct (ps.map Prod.fst ++ decls.map Prod.fst ++ parts.map Part.name) &&
    distinct (decls.bind flat) && ctl.1 != ctl.2.2.1 && parts.all (dataOnly ctl) &&
    equalSet (defs.map Prod.fst) (parts.map fun j => j.body.2.1) && align d)
  pure d

def design (top : String) (over : Params) : Grammar Design := do
  let defs ← sections 129
  ensure (distinct (defs.map Prod.fst))
  let ts ← need (findName defs top)
  let (d,rest) ← need ((shell (defs.filter (fun p => p.1 != top)) top over).run ts)
  ensure rest.isEmpty
  pure d

end Composition
