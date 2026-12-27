import ReadArtifact

namespace Pins
open HDL
-- Check a canonical JSON encoding against the exact text read from disk.
-- The host parser supplies only hints. Control characters are outside this format.
abbrev Chunks := List String

def consume : List Char → List Char → Option (List Char)
  | [], rest => some rest
  | _::_, [] => none
  | x::xs, y::ys => if x = y then consume xs ys else none

def spells : Chunks → List Char → Bool
  | [], rest => rest.isEmpty
  | p::ps, cs =>
    match consume p.data cs with
    | none => false
    | some rest => spells ps rest

theorem consumed (p cs rest : List Char) (h : consume p cs = some rest) : p ++ rest = cs := by
  induction p generalizing cs with
  | nil => exact (Option.some.inj h).symm
  | cons x xs ih =>
    cases cs with
    | nil => contradiction
    | cons y ys =>
      rw [consume] at h
      by_cases e : x = y
      · rw [if_pos e] at h
        subst y
        exact congrArg (List.cons x) (ih _ h)
      · rw [if_neg e] at h; contradiction

theorem exactText (ps : Chunks) (cs : List Char) (h : spells ps cs = true) :
    ps.bind String.data = cs := by
  induction ps generalizing cs with
  | nil => cases cs with
           | nil => rfl
           | cons => contradiction
  | cons p ps ih =>
    rw [spells] at h
    cases e : consume p.data cs with
    | none => rw [e] at h; contradiction
    | some xs =>
      rw [e] at h
      change p.data ++ ps.bind String.data = cs
      rw [ih _ h]
      exact consumed _ _ _ e

def escape (c : Char) : List Char :=
  if c = '"' ∨ c = '\\' then ['\\', c]
  else if c.toNat < 32 then ['\n'] else [c]

def quoted (s : String) := "\"" ++ String.mk (s.data.bind escape) ++ "\""
def array (items : List Chunks) := ["["] ++ List.join (items.intersperse [","]) ++ ["]"]
def strings (ss : Names) := array (ss.map fun s => [quoted s])
def table (rows : List Names) := array (rows.map strings)

def terms (g : Term) : String × Names :=
  match g with
  | .bit b => (if b then "one" else "zero", [])
  | .inv (.ref a) => ("not",[a])
  | .bin op (.ref a) (.ref b) =>
    (match op with
      | 3 => "and" | 4 => "nand" | 5 => "or" | 6 => "nor" | 7 => "xor"
      | _ => "", [a,b])
  | _ => ("",[])

def node (g : Net) :=
  let (op,args) := terms g.2
  ["{\"id\":",quoted g.1,",\"op\":",quoted op,",\"args\":"] ++ strings args ++ ["}"]

def port (ys : Program) (p : String × Bool) :=
  let start := ["{\"name\":",quoted p.1,",\"direction\":"]
  if p.2 then
    match ys.lookup p.1 with
    | some (.ref id) => start ++ ["\"output\",\"width\":1,\"source\":",quoted id,"}"]
    | _ => []
  else start ++ ["\"input\",\"width\":1}"]

def graph (g : Module) :=
  let n := g.2.2.1.length
  let ps := g.2.1.map (port ((equations g).drop n))
  ["{\"ir_version\":\"logic-ir/1.0\",\"module\":",quoted g.1,",\"ports\":"] ++
    array ps ++ [",\"nodes\":"] ++ array (((equations g).take n).map node) ++ ["}"]

def artifact (a : Artifact) :=
  ["{\"tokens\":"] ++ strings a.2.1 ++ [",\"logic\":"] ++ graph (decoded a) ++ ["}"]

def bundle (b : Bundle) :=
  ["{\"diagram\":"] ++ graph b.2.1.1 ++ [",\"actual\":"] ++ artifact b.2.2.1 ++
    [",\"reference\":"] ++ ((b.2.2.2.map artifact).getD ["null"]) ++ ["}"]
end Pins
