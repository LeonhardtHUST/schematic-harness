import Encoded
namespace Pins
open HDL

abbrev Pairs := List (String × String)
abbrev Rows := List Names
def pairs : Names → Option Pairs
  | [] => some []
  | a::b::rest => do
    let xs ← pairs rest
    guard (!has a (xs.map Prod.fst))
    return (a,b) :: xs
  | _ => none

-- Each unit gives the input pins, followed by its output pin.
abbrev UnitPins := String × Names
def quad : List UnitPins :=
  [("A",["1","2","3"]),("B",["4","5","6"]),("C",["9","10","8"]),("D",["12","13","11"])]
def model : String → Option (String × List UnitPins)
  | "SN74HC00N" => some ("nand",quad)
  | "SN74HC08N" => some ("and",quad)
  | "SN74HC32N" => some ("or",quad)
  | "SN74HC86N" => some ("xor",quad)
  | "SN74HC02N" => some ("nor",
    [("A",["2","3","1"]),("B",["5","6","4"]),("C",["8","9","10"]),("D",["11","12","13"])])
  | "SN74HC04N" => some ("not",
    [("A",["1","2"]),("B",["3","4"]),("C",["5","6"]),("D",["9","8"]),
     ("E",["11","10"]),("F",["13","12"])])
  | _ => none

structure Gate where
  id : String
  op : String
  args : Names
  net : String

def roles (u : UnitPins) : Pairs :=
  let names := if u.2.length == 2 then ["A","Y"] else ["A","B","Y"]
  (names.map (fun x => u.1 ++ "." ++ x)).zip u.2

def part (gnd vcc : String) (info pins power required units : Names) : Option (List Gate) := do
  let [id,kind,cls,value,family] := info | none
  let wires ← pairs pins
  let supply ← pairs power
  let mapping ← pairs units
  let (op,layout) ←
    if cls == "logic_gate" then do
      guard (value == "" && family == "" && supply.isEmpty && required.isEmpty && mapping.isEmpty)
      let some op := ["not","and","or","nand","nor","xor"].find? (fun k => kind == "logic_basic." ++ k) | none
      pure (op,[("",if op == "not" then ["A","Y"] else ["A","B","Y"])])
    else do
      guard (cls == "independently_powered_ic" && family == "logic_gate_ic")
      let (op,layout) ← model value
      guard (kind == "logic_basic." ++ op && equalSet supply [("7",gnd),("14",vcc)] &&
        distinct required && equalSet required ["7","14"] && equalSet mapping (layout.bind roles))
      pure (op,layout)
  guard (equalSet (wires.map Prod.fst) (layout.bind Prod.snd))
  layout.mapM fun (unit,ps) => do
    let name := if unit.isEmpty then id else id ++ "." ++ unit
    let nets ← ps.mapM wires.lookup
    let y ← nets.getLast?
    return ⟨name,op,nets.dropLast,y⟩

def components (gnd vcc : String) (nets : Names) : Rows → Option (List Gate)
  | [] => some []
  | i::p::s::r::u::rest => do
    guard (s.isEmpty || subset [gnd,vcc] nets)
    return (← part gnd vcc i p s r u) ++ (← components gnd vcc nets rest)
  | _ => none

def expr (sources : Pairs) (g : Gate) : Option Net := do
  let args ← g.args.mapM sources.lookup
  match args with
  | [a] => return ("@" ++ g.id, .inv (.ref a))
  | [a,b] => return ("@" ++ g.id, .bin (gateOp g.op) (.ref a) (.ref b))
  | _ => none

-- The contract identifies physical nets. Only a distinct port can be an
-- alias, and it must refer directly to an existing, non-alias output.
def adapted (names : Pairs) (k : String) : Option String := do
  let x ← names.lookup k
  guard (identifier (ascii x) && !reserved x)
  if identifier (ascii k) && !reserved k then guard (x == k)
  return x

def extract (rows : Rows) : Option Module := do
  let [name,gnd,vcc]::ins::outs::idle::nets::aliases::labels::chips := rows | none
  let names ← pairs labels
  let alias ← pairs aliases
  let keys := alias.map Prod.fst
  guard (distinct nets && distinct idle && distinct (ins ++ outs ++ [gnd,vcc]) &&
    equalSet (names.map Prod.fst) (ins ++ outs) && distinct (names.map Prod.snd) &&
    subset ins nets && !outs.isEmpty)
  guard (all (fun p => has p.1 outs && !has p.1 nets && has p.2 outs && !has p.2 keys) alias)
  let xs ← ins.mapM (adapted names)
  let ys ← outs.mapM (adapted names)
  let ports := xs.map (·,false) ++ ys.map (·,true)
  let observed := outs.map (fun y => (alias.lookup y).getD y)
  let gates ← components gnd vcc nets chips
  let inputsUsed := gates.bind Gate.args
  let drivers := ins.zip xs ++ [(gnd,"@" ++ gnd),(vcc,"@" ++ vcc)] ++
    gates.map (fun g => (g.net,"@" ++ g.id))
  guard (!gates.isEmpty && distinct (drivers.map Prod.fst) &&
    distinct (ins ++ outs ++ [gnd,vcc] ++ gates.map Gate.id) &&
    subset (observed ++ inputsUsed ++ gates.map Gate.net) nets && subset idle (gates.map Gate.id))
  guard (all (fun g => if has g.id idle then
      !has g.net (inputsUsed ++ observed) && all (· == gnd) g.args
    else has g.net (inputsUsed ++ observed)) gates)
  let nodes ← gates.mapM (expr drivers)
  let supplies := [(gnd,false),(vcc,true)].filter (fun x => has x.1 inputsUsed)
  let ns := nodes ++ supplies.map (fun (net,b) => ("@" ++ net, Term.bit b))
  let outputs ← (ys.zip observed).mapM fun (y,n) => do
    let driver ← drivers.lookup n
    return (y,Term.ref driver)
  return (name,ports,ns.map Prod.fst,ns ++ outputs)

def matchesGraph (m g : Module) :=
  decide (m.1 = g.1) && (decide (m.2.1 = g.2.1) && equalSet (equations m) (equations g))

def checked (rows : Rows) (g : Module) :=
  match extract rows with
  | none => false
  | some m => matchesGraph m g

theorem solutions (m g : Module) (h : matchesGraph m g = true) (s v : Values) :
    Solution m s v ↔ Solution g s v := by
  have hp : inputs m = inputs g := by
    unfold inputs
    rw [of_decide_eq_true (both (both h).2).1]
  have e := both (both (both h).2).2
  unfold Solution
  rw [hp]
  exact ⟨fun x => ⟨x.1,transport _ _ e.2 v x.2⟩,fun x => ⟨x.1,transport _ _ e.1 v x.2⟩⟩

theorem physical (rows : Rows) (g a : Module) (h : checked rows g = true)
    (eq : Equivalent g a) : ∃ m, extract rows = some m ∧ Equivalent m a := by
  unfold checked at h
  cases bind : extract rows with
  | none => rw [bind] at h; contradiction
  | some m =>
    rw [bind] at h
    have ports := of_decide_eq_true (both (both h).2).1
    have ins : inputs m = inputs g := by unfold inputs; rw [ports]
    have outs : outputs m = outputs g := by unfold outputs; rw [ports]
    refine ⟨m,rfl,ins.symm ▸ eq.1,outs.symm ▸ eq.2.1,?_,eq.2.2.2.1,?_⟩
    · intro s
      obtain ⟨v,hv⟩ := eq.2.2.1 s
      exact ⟨v,(solutions _ _ h s v).mpr hv⟩
    · intro s v w hv hw
      rw [outs]
      exact eq.2.2.2.2 s v w ((solutions _ _ h s v).mp hv) hw
end Pins
