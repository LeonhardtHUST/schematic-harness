import Grammar
namespace HDL
inductive Term where
  | ref : String → Term
  | bit : Bool → Term
  | inv : Term → Term
  | bin : Nat → Term → Term → Term
  | mux : Term → Term → Term → Term
  deriving Repr, Inhabited, DecidableEq

abbrev Net := String × Term
abbrev Ports := List (String × Bool) -- true = output
abbrev Body := List String × List Net
abbrev Module := String × Ports × Body

-- Verilog-2005 reserved words grouped by first byte.
def reserved (s : String) : Bool :=
  match ascii s with
  | 97 :: _ => ["always","and","assign","automatic"].contains s
  | 98 :: _ => ["begin","buf","bufif0","bufif1"].contains s
  | 99 :: _ => ["case","casex","casez","cell","cmos","config"].contains s
  | 100 :: _ => ["deassign","default","defparam","design","disable"].contains s
  | 101 :: _ => ["edge","else","end","endcase","endconfig","endfunction","endgenerate","endmodule","endprimitive","endspecify","endtable","endtask","event"].contains s
  | 102 :: _ => ["for","force","forever","fork","function"].contains s
  | 103 :: _ => ["generate","genvar"].contains s
  | 104 :: _ => ["highz0","highz1"].contains s
  | 105 :: _ => ["if","ifnone","incdir","include","initial","inout","input","instance","integer"].contains s
  | 106 :: _ => ["join"].contains s
  | 108 :: _ => ["large","liblist","library","localparam"].contains s
  | 109 :: _ => ["macromodule","medium","module"].contains s
  | 110 :: _ => ["nand","negedge","nmos","nor","noshowcancelled","not","notif0","notif1"].contains s
  | 111 :: _ => ["or","output"].contains s
  | 112 :: _ => ["parameter","pmos","posedge","primitive","pull0","pull1","pulldown","pullup","pulsestyle_onevent","pulsestyle_ondetect"].contains s
  | 114 :: _ => ["rcmos","real","realtime","reg","release","repeat","rnmos","rpmos","rtran","rtranif0","rtranif1"].contains s
  | 115 :: _ => ["scalared","showcancelled","signed","small","specify","specparam","strong0","strong1","supply0","supply1"].contains s
  | 116 :: _ => ["table","task","time","tran","tranif0","tranif1","tri","tri0","tri1","triand","trior","trireg"].contains s
  | 117 :: _ => ["unsigned","use","uwire"].contains s
  | 118 :: _ => ["vectored"].contains s
  | 119 :: _ => ["wait","wand","weak0","weak1","while","wire","wor"].contains s
  | 120 :: _ => ["xnor","xor"].contains s
  | _ => false

def ident := satisfy (fun s => identifier (ascii s) && !reserved s)
def binOp : String → Nat × Nat
  | "&" => (3,3)
  | "^" => (2,7)
  | "|" => (1,5)
  | _ => (0,0)

def chain (rhs : Nat → Grammar Term) (min : Nat) : Nat → Term → Grammar Term
  | 0, _ => reject
  | k+1, a => do
    let op ← look
    let (prec,code) := binOp op
    if prec > 0 && min ≤ prec then
      want op
      let b ← rhs (prec+1)
      chain rhs min k (.bin code a b)
    else if min == 0 && op == "?" then
      want "?"
      let yes ← rhs 0
      want ":"
      pure (.mux a yes (← rhs 0))
    else pure a

def atom (sub : Nat → Grammar Term) : Grammar Term := do
  let t ← look
  if t == "(" then
    want "("
    let a ← sub 0
    want ")"
    pure a
  else if t == "~" then
    want "~"
    if (← look) == "~" then reject else pure (.inv (← sub 4))
  else if t == "1'b1" || t == "1'B1" then want t; pure (.bit true)
  else if t == "1'b0" || t == "1'B0" then want t; pure (.bit false)
  else pure (.ref (← ident))

def expression : Nat → Nat → Grammar Term
  | 0, _ => reject
  | n+1, min => do
    let a ← atom (expression n)
    chain (expression n) min (n+1) a

def ports : Nat → Option Bool → Grammar Ports
  | 0, _ => reject
  | k+1, last => do
    let t ← look
    let out ← if t == "input" || t == "output" then do
        want t
        let _ ← optionalToken "wire"
        pure (t == "output")
      else match last with
        | none => reject
        | some b => pure b
    let name ← ident
    if ← optionalToken "," then
      pure ((name,out) :: (← ports k (some out)))
    else pure [(name,out)]

def declarations (expr : Grammar Term) : Nat → Option Bool → Grammar Body
  | 0, _ => reject
  | k+1, init => do
    let name ← ident
    let hasValue ← optionalToken "="
    if init.getD hasValue != hasValue then reject else
      let drivers ← if hasValue then do pure [(name, ← expr)] else pure []
      if ← optionalToken "," then
        let (ws,ns) ← declarations expr k (some hasValue)
        pure (name :: ws,drivers ++ ns)
      else pure ([name],drivers)

def gateOp : String → Nat
  | "not" => 2
  | "and" => 3
  | "nand" => 4
  | "or" => 5
  | "nor" => 6
  | "xor" => 7
  | _ => 0

def item (n : Nat) : Grammar Body := do
  let op ← look
  let expr := expression n 0
  if op == "wire" then
    want op
    declarations expr n none
  else if op == "assign" then
    want op
    let id ← ident
    want "="
    pure ([],[(id,← expr)])
  else if gateOp op != 0 then
    want op
    if (← look) != "(" then
      let _ ← ident
    want "("
    let id ← ident
    want ","
    let a ← expr
    let term ← if op == "not" then pure (.inv a) else do
        want ","
        pure (.bin (gateOp op) a (← expr))
    want ")"
    pure ([],[(id,term)])
  else reject

def body (n : Nat) : Nat → Grammar Body
  | 0 => reject
  | k+1 => do
    if ← optionalToken "endmodule" then pure ([],[])
    else
      let (ws,ns) ← item n
      want ";"
      let (xs,ys) ← body n k
      pure (ws ++ xs, ns ++ ys)

def scalar (n : Nat) : Grammar Module := do
  want "module"
  let name ← ident
  want "("
  let ps ← ports n none
  want ")"
  want ";"
  pure (name,ps,← body n n)

-- The syntax of the checked scalar subset. Declaration, connectivity and
-- driver checks are separate from parsing and from Boolean equivalence.
theorem parseScalar (n : Nat) (s : Stream) (m : Module) :
    (scalar n).run s = some (m,[]) ↔ (scalar n).derives s m [] :=
  (scalar n).correct _ _ _

end HDL
