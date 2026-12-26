import SVBits

open HDL
namespace SV

-- clock, rising edge, reset, active-high, asynchronous
abbrev Control := String × Bool × String × Bool × Bool
-- Q name, D port name and reset bit, in declaration order
abbrev Reg := String × String × Bool
abbrev Shape := Params × List Group × List Group × Names
abbrev Interface := Control × List Reg × Shape
abbrev Machine := Interface × Module

def assignment (vector : Bool) (scope : Scope) (blocking : Bool) (n : Nat) :
    Grammar Program := do
  let lhs ← reference scope blocking
  want (if blocking then "=" else "<=")
  let ts ← if vector then vectorExpr scope lhs.length n 0
    else do pure [← expression n 0]
  want ";"
  ensure (lhs.length == ts.length)
  pure (lhs.zip ts)

def statements (p : Grammar Program) : Nat → Grammar Program
  | 0 => reject
  | k+1 => do
    let first ← p
    if ← optionalToken "end" then pure first
    else pure (first ++ (← statements p k))

def block (p : Grammar Program) (n : Nat) : Grammar Program := do
  if ← optionalToken "begin" then statements p n else p

-- In a blocking block a reference to another destination must follow
-- its definition. Between blocks maintain a declarative equation system.
def blockingOrder (names : Names) : Program → Bool
  | [] => true
  | (d,e) :: rest =>
    reads (names.filter (fun i => i != d && !has i (rest.map Prod.fst))) e &&
      blockingOrder names rest

def comb (p : Grammar Program) (names : Names) (n : Nat) : Nat → Grammar Program
  | 0 => reject
  | k+1 => do
    if ← optionalToken "assign" then
      let drivers ← p
      pure (drivers ++ (← comb p names n k))
    else if ← optionalToken "always_comb" then
      let drivers ← block p n
      ensure (blockingOrder names drivers)
      pure (drivers ++ (← comb p names n k))
    else pure []

def edge (decls : List Decl) : Grammar (String × Bool) := do
  let t ← satisfy (fun t => t == "posedge" || t == "negedge")
  let id ← svName
  ensure (findName decls id == some (some false,none))
  pure (id,t == "posedge")

def control (decls : List Decl) : Grammar (Control × Bool) := do
  want "always_ff"
  want "@"
  want "("
  let (clk,up) ← edge decls
  let async ← if ← optionalToken "or" then do pure (some (← edge decls)) else pure none
  want ")"
  let outer ← optionalToken "begin"
  want "if"
  want "("
  let low ← optionalToken "!"
  let rst ← svName
  ensure (rst != clk && findName decls rst == some (some false,none))
  ensure (async.isNone || async == some (rst,!low))
  want ")"
  pure ((clk,up,rst,!low,async.isSome),outer)

def fresh (names : Names) : Nat → Nat → Option (String × Nat)
  | 0, _ => none
  | k+1, i =>
    let id := "_seq" ++ toString i
    if has id names then fresh names k (i+1) else some (id,i+1)

-- Construct the register cut from the source declarations and writes.
-- Output registers need a separate Q input so an output cannot be read
-- in lieu of the previous state. D port names are allocated independently.
def registerList (vector : Bool) (names : Names) (init : Program) :
    List (String × Bool) → Nat → Nat → Option (List Reg)
  | [], _, _ => some []
  | (target,out) :: rest, i, j => do
    let some (.bit v) := findName init target | none
    let (q,next) ← if !out then some (target,j)
      else if vector then some ("__reg_" ++ toString i,j)
      else fresh names (names.length+1) j
    let (d,k) ← fresh names (names.length+1) next
    return (q,d,v) :: (← registerList vector names init rest (i+1) k)

def rename (qs : List (String × String)) : Term → Term
  | .ref id => .ref ((findName qs id).getD id)
  | .bit b => .bit b
  | .inv a => .inv (rename qs a)
  | .bin k a b => .bin k (rename qs a) (rename qs b)
  | .mux a b c => .mux (rename qs a) (rename qs b) (rename qs c)

def cut (vector : Bool) (name : String) (ps : Params) (ports locals : List Decl)
    (ctl : Control) (assigns init next : Program) : Option Machine := do
  let decls := ports ++ locals
  let names := decls.bind flat
  let writes := next.map Prod.fst
  let resets := init.map Prod.fst
  let writable := (decls.filter (fun d => d.2.1 != some false)).bind flat
  let driven := assigns.map Prod.fst ++ writes
  if !distinct driven || !distinct resets || !equalSet resets writes ||
      !equalSet writable driven || writes.isEmpty then none else
  let groups := decls.filter (fun d => has ((flat d).headD "") writes)
  let targets := groups.bind fun d => (flat d).map fun b => (b,d.2.1 == some true)
  if !equalSet (targets.map Prod.fst) writes then none else
  let regs ← registerList vector names init targets 0 0
  let qs := (targets.map Prod.fst).zip (regs.map Prod.fst)
  let ds := (targets.map Prod.fst).zip (regs.map (fun r => r.2.1))
  let outputs := qs.filter (fun p => p.1 != p.2)
  let aliases := outputs.map (fun p => (p.1,Term.ref p.2))
  let dataNames := names.filter (fun n => n != ctl.1 && n != ctl.2.2.1)
  if !all (fun p => reads dataNames p.2) (assigns ++ next) then none else
  let equations := (assigns ++ next).map fun p =>
    ((findName ds p.1).getD p.1,rename qs p.2)
  let psCut := decls.bind fun d => (flat d).bind fun b =>
    if b == ctl.1 || b == ctl.2.2.1 then [] else
    let public := if d.2.1.isSome then [(b,d.2.1.getD false)] else []
    match findName qs b, findName ds b with
    | some q, some x => public ++ [(q,false),(x,true)]
    | _, _ => public
  let internal := (locals.bind flat).filter (fun i => !has i writes)
  let states := groups.map fun d => group (d.1,none,d.2.2)
  let shape : Shape := (ps,ports.map group,if vector then states else [],ports.bind flat)
  return ((ctl,regs,shape),name,psCut,internal,aliases ++ equations)

def parser (cfg : Override) (n : Nat) : Grammar Machine := do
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
  ensure (distinct (ps.map Prod.fst ++ decls.map Prod.fst) && distinct names &&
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
  need (cut cfg.1 name ps ports ws ctl assigns init next)

theorem parses (cfg : Override) (n : Nat) (s : Stream) (m : Machine) :
    (parser cfg n).run s = some (m,[]) ↔ (parser cfg n).derives s m [] :=
  (parser cfg n).correct _ _ _
end SV
