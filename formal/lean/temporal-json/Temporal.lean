import SVTrace

-- Ordered JSON emitted by the sequential front ends. A string token
-- retains its opening quote so "null" cannot be mistaken for null.
namespace Temporal
open HDL SV

def whitespace (c : Char) : Bool := c == ' ' || c == '\t' || c == '\n' || c == '\r'
def plain (c : Char) : Bool := c != '"' && c != '\\' && 32 ≤ c.toNat && c.toNat ≤ 126

def scan : Nat → List Char → Stream → Option Stream
  | 0, _, _ => none
  | n+1, chars, acc => do
    let c::cs := chars.dropWhile whitespace | return acc.reverse
    if c == '"' then
      let '"'::tail := cs.dropWhile plain | none
      scan n tail (String.mk (c :: cs.takeWhile plain) :: acc)
    else if digit c.toNat then
      let more := fun x : Char => digit x.toNat
      scan n (cs.dropWhile more) (String.mk (c :: cs.takeWhile more) :: acc)
    else if c == 'n' then
      let 'u'::'l'::'l'::tail := cs | none
      scan n tail ("null" :: acc)
    else if ['{','}', '[',']',',',':'].contains c then
      scan n cs (String.singleton c :: acc)
    else none

abbrev Raw := List String

-- The input format has no commas inside its string literals. Retain
-- the comma at the end of each chunk, including consecutive separators.
def prepend (c : Char) : Raw → Raw
  | [] => [String.singleton c]
  | s :: ss => String.mk (c :: s.data) :: ss

def splitAtComma (acc : Raw) (c : Char) :=
  if c = ',' then "," :: acc else prepend c acc

def partition (cs : List Char) : Raw := cs.reverse.foldl splitAtComma []

private theorem revFold (xs ys : List Char) :
    (xs.reverseAux ys).foldl splitAtComma [] = ys.foldl splitAtComma (partition xs) := by
  induction xs generalizing ys with
  | nil => rfl
  | cons c cs ih =>
    change (cs.reverseAux (c::ys)).foldl splitAtComma [] =
      ys.foldl splitAtComma ((cs.reverseAux [c]).foldl splitAtComma [])
    rw [ih (c::ys),ih [c]]
    rfl

theorem lossless (cs : List Char) : (partition cs).bind String.data = cs := by
  induction cs with
  | nil => rfl
  | cons c cs ih =>
    have step : partition (c::cs) = splitAtComma (partition cs) c := by
      exact revFold cs [c]
    rw [step,splitAtComma]
    by_cases eq : c = ','
    · rw [if_pos eq,eq]
      exact congrArg (List.cons ',') ih
    · rw [if_neg eq]
      cases h : partition cs with
      | nil => rw [h] at ih; exact congrArg (List.cons c) ih
      | cons => rw [h] at ih; exact congrArg (List.cons c) ih

def lexJSON (raw : Raw) : Option Stream := do
  let chunks ← raw.mapM (fun s => scan fuel s.data [])
  pure chunks.join

def key (name : String) : Grammar Unit := do
  want ("\"" ++ name)
  want ":"

def nextKey (name : String) : Grammar Unit := do
  want ","
  key name

def stringVal : Grammar String := do
  let t ← satisfy fun t => t.data.head? == some '"'
  pure (String.mk (t.data.drop 1))

def natural : Grammar Nat := do
  let t ← satisfy (fun _ => true)
  need (decimal t)

def bitVal : Grammar Bool := do
  let t ← satisfy fun t => t == "0" || t == "1"
  pure (t == "1")

def choose (a b : String) : Grammar Bool := do
  let s ← stringVal
  ensure (s == a || s == b)
  pure (s == a)

def items (g : Grammar α) : Nat → Grammar (List α)
  | 0 => reject
  | n+1 => do
    let x ← g
    if ← optionalToken "," then pure (x :: (← items g n)) else pure [x]

def array (g : Grammar α) : Grammar (List α) := do
  want "["
  if ← optionalToken "]" then pure []
  else
    let xs ← items g fuel
    want "]"
    pure xs

def param : Grammar Param := do
  let name ← stringVal
  ensure (identifier (ascii name))
  want ":"
  pure (name, ← natural)

def parameters : Grammar Params := do
  want "{"
  if ← optionalToken "}" then pure []
  else
    let ps ← items param 128
    ensure (distinct (ps.map Prod.fst))
    want "}"
    pure ps

def node : Grammar Net := do
  want "{"
  key "id"
  let id ← stringVal
  nextKey "op"
  let op ← stringVal
  nextKey "args"
  let args ← array stringVal
  want "}"
  match op, args with
  | "zero", [] => pure (id,.bit false)
  | "one", [] => pure (id,.bit true)
  | "not", [a] => pure (id,.inv (.ref a))
  | k, [a,b] => do
    ensure (gateOp k > 2)
    pure (id,.bin (gateOp k) (.ref a) (.ref b))
  | _, _ => reject

def port : Grammar (String × Option String) := do
  want "{"
  key "name"
  let name ← stringVal
  nextKey "direction"
  let out ← choose "output" "input"
  nextKey "width"
  want "1"
  let source ← if out then do
      nextKey "source"
      pure (some (← stringVal))
    else pure none
  want "}"
  pure (name,source)

def graph : Grammar HDL.Module := do
  want "{"
  key "ir_version"
  want "\"logic-ir/1.0"
  nextKey "module"
  let name ← stringVal
  nextKey "ports"
  let ps ← array port
  nextKey "nodes"
  let nodes ← array node
  want "}"
  let ys := ps.filterMap fun p => p.2.map fun wire => (p.1,Term.ref wire)
  ensure (!ys.isEmpty)
  pure (name,ps.map fun p => (p.1,p.2.isSome),nodes.map Prod.fst,nodes ++ ys)

def bound : Grammar (Option Nat) := do
  if ← optionalToken "null" then pure none else pure (some (← natural))

def bit : Grammar Bit := do
  want "{"
  key "index"
  let i ← bound
  nextKey "name"
  let name ← stringVal
  want "}"
  pure (i,name)

def bus (state : Bool) : Grammar Group := do
  want "{"
  key "name"
  let name ← stringVal
  nextKey "direction"
  let dir ← if state then do
      want "\"state"
      pure none
    else pure (some (← choose "output" "input"))
  nextKey "left"
  let l ← bound
  nextKey "right"
  let r ← bound
  nextKey "width"
  let w ← natural
  nextKey "bits"
  let bs ← array bit
  want "}"
  let range ← match l,r with
    | none, none => pure none
    | some x, some y => do
      ensure (width x y ≤ 256)
      pure (some (x,y))
    | _, _ => reject
  ensure (w == bs.length && bs == bits name range)
  pure ((name,dir,range),bs)

def controls : Grammar Control := do
  nextKey "clock"
  want "{"
  key "edge"
  let rising ← choose "posedge" "negedge"
  nextKey "name"
  let clk ← stringVal
  want "}"
  nextKey "reset"
  want "{"
  key "name"
  let rst ← stringVal
  nextKey "active"
  let active ← bitVal
  nextKey "kind"
  let async ← choose "async" "sync"
  want "}"
  pure (clk,rising,rst,active,async)

def register : Grammar Reg := do
  want "{"
  key "name"
  let name ← stringVal
  nextKey "next"
  let d ← stringVal
  nextKey "reset"
  let value ← bitVal
  want "}"
  pure (name,d,value)

def machine (ps : Params) : Grammar (Bool × Machine) := do
  want "{"
  key "ir_version"
  let vector ← choose "sequential-vector/1.0" "sequential-ir/1.0"
  let (ports,states) ← if vector then do
      nextKey "ports"
      let ports ← array (bus false)
      nextKey "state"
      let states ← array (bus true)
      nextKey "core"
      want "{"
      key "ir_version"
      want "\"sequential-ir/1.0"
      pure (ports,states)
    else pure ([],[])
  let ctl ← controls
  nextKey "portOrder"
  let ns ← array stringVal
  nextKey "registers"
  let regs ← array register
  nextKey "logic"
  let g ← graph
  want "}"
  if vector then want "}"
  let allPorts := if vector then ports else ns.map fun n => group (n,some (has n (outputs g)),none)
  pure (vector,(ctl,regs,ps,allPorts,states,ns),g)

-- Token streams are witnesses. A derivation must cover both files and
-- consume all tokens. In particular no field can be silently overwritten.
def Decodes (ir params : Raw) (v : Bool) (m : Machine) : Prop :=
  ∃ pt ts ps, lexJSON params = some pt ∧ parameters.derives pt ps [] ∧
    lexJSON ir = some ts ∧ (machine ps).derives ts (v,m) []

def finish (p : Grammar α) (s : Stream) : Option α := do
  let (a,[]) ← p.run s | none
  pure a

def decode (ir params : Raw) : Option (Bool × Machine) := do
  let ps ← finish parameters (← lexJSON params)
  finish (machine ps) (← lexJSON ir)

private theorem boundValue {x : Option α} {f : α → Option β} {y : β}
    (h : x.bind f = some y) : ∃ a, x = some a ∧ f a = some y := by
  cases x with
  | none => contradiction
  | some a => exact ⟨a,rfl,h⟩

theorem done (p : Grammar α) (s : Stream) (x : α) :
    finish p s = some x ↔ p.derives s x [] := by
  constructor
  · intro h
    unfold finish at h
    obtain ⟨⟨a,r⟩,e,k⟩ := boundValue h
    cases r with
    | cons => contradiction
    | nil =>
      have eq : a = x := Option.some.inj k
      subst a
      exact (p.correct _ _ _).mp e
  · intro h
    unfold finish
    rw [(p.correct _ _ _).mpr h]
    rfl

theorem exactDecode (ir params : Raw) (v : Bool) (m : Machine) :
    decode ir params = some (v,m) ↔ Decodes ir params v m := by
  constructor
  · intro h
    obtain ⟨pt,ep,k⟩ := boundValue h
    obtain ⟨ps,eb,k⟩ := boundValue k
    obtain ⟨ts,ei,eg⟩ := boundValue k
    exact ⟨pt,ts,ps,ep,(done _ _ _).mp eb,ei,(done _ _ _).mp eg⟩
  · rintro ⟨pt,ts,ps,ep,eb,ei,eg⟩
    unfold decode
    rw [ep,ei]
    change (finish parameters pt).bind (fun ps => finish (machine ps) ts) = _
    rw [(done _ _ _).mpr eb]
    exact (done _ _ _).mpr eg

theorem unique {ir params : Raw} {v w : Bool} {a b : Machine}
    (ha : Decodes ir params v a) (hb : Decodes ir params w b) : v = w ∧ a = b := by
  exact Prod.mk.inj (Option.some.inj (((exactDecode _ _ _ _).mpr ha).symm.trans
    ((exactDecode _ _ _ _).mpr hb)))

theorem traces {ir params : Raw} {v : Bool} {a : Machine} {b : SV.Bundle}
    (h : Decodes ir params v (SV.graph b)) (source : SV.Verified b)
    (read : Decodes ir params v a) (q : Q) (events : List Event) :
    Sequential.trace (step (SV.parsed b).1 (SV.left b)) q events =
    Sequential.trace (step a.1 (SV.right b)) q events := by
  rw [(unique read h).2]
  exact source.2.2.2.2.2 q events

end Temporal
