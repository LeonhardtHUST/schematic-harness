import PinProof

namespace Exchange
open HDL Pins
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- Author-assigned IDs for the frozen adder. Names and positions do not
-- establish identity across projects or revisions.
def packages : Pairs := [("U1","pkg-1"),("U2","pkg-2"),("U3","pkg-3")]
def networks : Pairs :=
  [("A","net-1"),("B","net-2"),("NAB","net-3"),("N1","net-4"),
   ("N2","net-5"),("X","net-6"),("GND","net-7"),("VCC","net-8"),
   ("CIN","net-9"),("NXC","net-10"),("N3","net-11"),("N4","net-12"),
   ("SUM","net-13"),("COUT","net-14"),("NC1","net-15"),("NC2","net-16"),
   ("NC3","net-17")]
def idle : Pairs := [("U3.B","NC1"),("U3.C","NC2"),("U3.D","NC3")]

-- Reconstruct the entire canonical text in chunks. No parser or field
-- selection on logical.json supplies any of the values below.
def block (pad left right : String) (items : List Chunks) : Chunks :=
  let lines := items.map fun item => pad :: "  " :: item
  [left,"\n"] ++ (lines.intersperse [",\n"]).join ++ ["\n",pad,right]

def obj (pad : String) (fields : List (String × Chunks)) : Chunks :=
  block pad "{" "}" (fields.map fun (key,value) => quoted key :: ": " :: value)

def list (pad : String) := block pad "[" "]"
def str (s : String) : Chunks := [quoted s]

-- These three digests and lengths are specification constants. The exchange
-- runner separately hashes the original input bytes.
def reference (file sha bytes : String) :=
  obj "    " [("file",str file),("sha256",str sha),("bytes",[bytes])]

def irSha := "32816b0012cbfe4965f82976dbfa46500161ff1967d8db521645b1039219af84"
def interfaceSha := "6ee03d31ed8280637e6ca1937d9080771b88f080a9b380348d85ec3bbb50cb59"

def sources := obj "  " [
  ("ir",reference "input.ir.json" irSha "7808"),
  ("interface",reference "interface.json" interfaceSha "160"),
  ("identity",reference "identity.json"
    "64504df8b794089ffcb851e2cf0fd56ccfe21db6a396283601cc8ab62b78f3e8" "1683")]

-- Keep fixed punctuation and keys together on the repeated rows. Reducing
-- the generic object formatter for every field increases the kernel's peak.
def terminal (pkg pin role net : String) (unit : Option String) (unused : Bool) :
    Option Chunks := do
  let netId ← networks.lookup net
  let intent := if unused && role == "Y" then "unusedOutput" else "connected"
  return [
    "{\n      \"id\": ",quoted (pkg ++ "." ++ pin),
    ",\n      \"packageId\": ",quoted pkg,
    ",\n      \"pinNumber\": ",quoted pin,
    ",\n      \"unitId\": ",(unit.map quoted).getD "null",
    ",\n      \"role\": ",quoted role,
    ",\n      \"netId\": ",quoted netId,
    ",\n      \"intent\": ",quoted intent,
    ",\n      \"visibility\": \"unspecified\"\n    }"]

def unitRows (chip pkg : String) (layout : UnitPins) (gate : Gate) :
    Option (Chunks × List Chunks) := do
  let (name,pins) := layout
  let [a,b,y] := pins | none
  let [x,z] := gate.args | none
  guard (gate.id == chip ++ "." ++ name && gate.op == "nand")
  let nc := idle.lookup gate.id
  if let some net := nc then
    guard (x == "GND" && z == "GND" && gate.net == net)
  let id := pkg ++ "." ++ name
  let row := [
    "{\n          \"id\": ",quoted id,",\n          \"name\": ",quoted name,
    ",\n          \"unused\": ",if nc.isSome then "true" else "false","\n        }"]
  let first ← terminal pkg a "A" x (some id) nc.isSome
  let second ← terminal pkg b "B" z (some id) nc.isSome
  let output ← terminal pkg y "Y" gate.net (some id) nc.isSome
  return (row,[first,second,output])

-- Pins.part checks the complete numbered pin map and supplies before using
-- the model's ordered A, B, Y roles, including C and D's non-monotone pins.
def chipRows : Pairs → Rows → Option (List Chunks × List Chunks)
  | [], [] => some ([],[])
  | (chip,pkg)::ids, info::pins::power::required::units::rest => do
    let [id,_,_,value,_] := info | none
    guard (id == chip && value == "SN74HC00N")
    let gates ← Pins.part "GND" "VCC" info pins power required units
    guard (gates.length == 4)
    let rows ← (quad.zip gates).mapM fun (layout,g) => unitRows chip pkg layout g
    let rails ← pairs power
    let ground ← terminal pkg "7" "GND" (← rails.lookup "7") none false
    let supply ← terminal pkg "14" "VCC" (← rails.lookup "14") none false
    let item := obj "    " [
      ("id",str pkg),("sheetInstanceId",str "sheet-1"),("componentId",str chip),
      ("population",str "fitted"),("partNumber",str value),
      ("units",list "      " (rows.map Prod.fst))]
    let (parts,terminals) ← chipRows ids rest
    return (item::parts,rows.bind Prod.snd ++ [ground,supply] ++ terminals)
  | _, _ => none

def network (ins outs : Names) (entry : String × String) : Chunks :=
  let (name,id) := entry
  let kind := if name == "GND" then "ground" else if name == "VCC" then "power"
    else if has name ins then "input" else if has name outs then "output" else "internal"
  ["{\n      \"id\": ",quoted id,",\n      \"name\": ",quoted name,
   ",\n      \"kind\": ",quoted kind,"\n    }"]

def render (rows : Rows) : Option Chunks := do
  let header::ins::outs::unused::names::aliases::_::chips := rows | none
  guard (header == ["adder","GND","VCC"] && ins == ["A","B","CIN"] &&
    outs == ["SUM","COUT"] && aliases.isEmpty && unused == idle.map Prod.fst &&
    distinct names && equalSet names (networks.map Prod.fst) &&
    names.length == 17 && distinct (networks.map Prod.snd))
  let (parts,terminals) ← chipRows packages chips
  guard (parts.length == 3 && terminals.length == 42)
  return obj "" [
    ("schemaVersion",str "design-logical/1.0"),("projectId",str "schematic-harness"),
    ("designId",str "nand-full-adder"),("revision",str "1"),("source",sources),
    ("packages",list "  " parts),("terminals",list "  " terminals),
    ("nets",list "  " (networks.map (network ins outs))),("proofs",["[]"])] ++ ["\n"]

elab "readLogical" : term => do
  let raw ← IO.FS.readFile "logical.json"
  return Lean.toExpr raw

def logical : String := readLogical

def matchesText (rows : Rows) (raw : String) : Bool :=
  match render rows with
  | none => false
  | some chunks => spells chunks raw.data

theorem exactProjection (rows : Rows) (raw : String) (h : matchesText rows raw = true) :
    ∃ chunks, render rows = some chunks ∧ chunks.bind String.data = raw.data := by
  unfold matchesText at h
  cases e : render rows with
  | none => rw [e] at h; contradiction
  | some chunks =>
    rw [e] at h
    exact ⟨chunks,rfl,exactText chunks raw.data h⟩

theorem checked : matchesText board.2 logical = true := by decide

theorem bound :
    (∃ chunks, render board.2 = some chunks ∧ chunks.bind String.data = logical.data) ∧
    Pins.Bound board UserCircuit.frozen :=
  ⟨exactProjection _ _ checked, Pins.bound⟩
end Exchange
