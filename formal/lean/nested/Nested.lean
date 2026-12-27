import Composition

open HDL SV Composition
namespace Nested

-- An instance carries its own specialized body and port bindings. For a
-- structural instance keep its children too, so that traces can be defined
-- directly on the original leaf equations in each nested scope.
inductive Forest
  | nil
  | leaf (i : Part) (rest : Forest)
  | branch (i : Part) (inside rest : Forest)

def parts : Forest → List Part
  | .nil => []
  | .leaf i rest | .branch i _ rest => i :: parts rest

def modules : Forest → Names
  | .nil => []
  | .leaf i rest => i.body.2.1 :: modules rest
  | .branch i inner rest => i.body.2.1 :: (modules inner ++ modules rest)

abbrev Definitions := List (String × Stream)
abbrev Descend := String → Params → Stream → Option (Machine × Forest)

def children (defs : Definitions) (ps : Params) (decls : List Decl)
    (descend : Descend) : Nat → Grammar Forest
  | 0 => reject
  | n+1 => do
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
    let (child,inner) ← need (descend m os ts)
    let ports := child.1.2.2.2.1
    ensure (child.2.1 == m && conns.length == ports.length)
    let nets ← ports.mapM (attach decls conns child.1.1)
    let qs := child.1.2.1.map Prod.fst
    let targets := child.1.2.2.2.2.1.bind fun g => g.2.map fun b => localName name b.2
    ensure (qs.length == targets.length)
    let i : Part := ⟨name,conns,(qs.zip targets) ++ nets.join,child⟩
    let rest ← if ← optionalToken "endmodule" then pure .nil else
      children defs ps decls descend n
    match inner with
    | .nil => pure (.leaf i rest)
    | _ => pure (.branch i inner rest)

-- Drop each structural ancestor from the lookup table on this branch only.
-- Other branches can instantiate it again with different actual parameters.
def shell (defs : Definitions) : Nat → String → Params → Grammar (Design × Forest)
  | 0, _, _ => reject
  | depth+1, top, over => do
    want "module"
    want top
    let ps ← header (true,over)
    want "("
    let ports ← portList true ps fuel none
    want ")"
    want ";"
    let ws ← locals true ps fuel none
    let decls := ports ++ ws
    let available := defs.filter (fun p => p.1 != top)
    let descend : Descend := fun m params ts => do
      if ts.contains "always_ff" then
        let some (child,[]) := (SV.parser (true,params) fuel).run ts | none
        pure (child,.nil)
      else
        let some ((nested,tree),[]) := (shell available depth m params).run ts | none
        pure (expand nested,tree)
    let tree ← children available ps decls descend 128
    let is := parts tree
    let i ← need is.head?
    let ctl := controlOf i
    let d : Design := ⟨top,ps,ports,ws,ctl,is⟩
    ensure (distinct (ps.map Prod.fst ++ decls.map Prod.fst ++ is.map Part.name) &&
      distinct (decls.bind flat) && ctl.1 != ctl.2.2.1 && is.all (dataOnly ctl) &&
      align d && separated d)
    pure (d,tree)

def parse (top : String) (over : Params) : Grammar (Design × Forest) := do
  let defs ← sections 129
  ensure (distinct (defs.map Prod.fst))
  let ts ← need (findName defs top)
  let ((d,t),rest) ← need ((shell defs 16 top over).run ts)
  let ms := modules t
  ensure (rest.isEmpty && decide (ms.length ≤ 128) && equalSet (defs.map Prod.fst) (top::ms))
  pure (d,t)

end Nested
