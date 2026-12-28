import ConeIndex
import ArtifactJSON
import ReadDiagram
import ReadNested

namespace Artifact
open HDL SV

abbrev Row := String × String × Params × Pins.Pairs × Names

-- Only the kernel evaluates these projections. Avoid generating native code
-- for the nested Option bindings on every fresh replay.

noncomputable def readRow (v : Value) : Option Row := do
  let xs ← obj v ["path","module","parameters","connections","state"]
  let ps ← fields (← xs.lookup "parameters")
  let params ← ps.mapM fun (k,t) => do
    let .num n := t | none
    pure (k,n)
  return (← get xs "path",← get xs "module",sorted params,
    ← bindings (← xs.lookup "connections"),← names (← xs.lookup "state"))

noncomputable def rows (v : Value) : Option (List Row) := do
  let rs ← (← list v).mapM readRow
  guard (!rs.isEmpty && distinct (rs.map Prod.fst))
  return rs

noncomputable def row (path : String) (rename : String → String) (i : Composition.Part) : Row :=
  (path ++ "." ++ i.name,i.body.2.1,sorted i.body.1.2.2.1,
   sorted i.connections,(Composition.privateQ i).map rename)

-- Traverse the tree checked against SV, retaining the parent row as well
-- as leaf rows. Project each private state name through every enclosing scope.
noncomputable def table : Nested.Forest → String → (String → String) → List Row
  | .nil,_,_ => []
  | .leaf i rest,path,f => row path f i :: table rest path f
  | .branch i inner rest,path,f =>
    row path f i :: (table inner (path ++ "." ++ i.name) (f ∘ Composition.resolve i) ++ table rest path f)

noncomputable def port (v : Value) : Option Diagram.Pin := do
  let xs ← obj v ["name","direction","net"]
  let dir ← get xs "direction"
  guard (dir == "input" || dir == "output")
  return (← get xs "name",dir == "output",← get xs "net")

noncomputable def flatPairs (xs : Pins.Pairs) (start := "") := xs.bind fun (k,t) => [start ++ k,t]

noncomputable def package (xs : Fields) (header ts : Names) : Option Diagram.Chip := do
  let supply ← bindings (← xs.lookup "power_unit_connections")
  let req ← names (← xs.lookup "required_supply_pins")
  let units ← fields (← xs.lookup "package_units")
  let roles ← (sorted units).mapM fun (unit,t) => do
    pure (flatPairs (← bindings t) (unit ++ "."))
  return (header,ts,flatPairs supply,req,roles.join)

noncomputable def chip (v : Value) : Option Diagram.Chip := do
  let xs ← fields v
  let id ← get xs "id"
  let kind ← get xs "type"
  let cls ← get xs "device_class"
  let ts := flatPairs (← bindings (← xs.lookup "terminals"))
  let basic := ["id","type","device_class","terminals"]
  if cls == "logic_gate" then
    guard (equalSet (xs.map Prod.fst) basic)
    return ([id,kind,cls,"",""],ts,[],[],[])
  else
    guard (equalSet (xs.map Prod.fst) (basic ++ ["value","device_kind","power_unit_connections",
      "required_supply_pins","package_units"]))
    package xs [id,kind,cls,← get xs "value",← get xs "device_kind"] ts

noncomputable def chipPins (p : Diagram.Chip) : Option Pins.Pairs := do
  let ts ← Pins.pairs p.2.1
  let supply ← Pins.pairs p.2.2.1
  return (ts ++ supply).map fun (k,n) => (Diagram.chipName p ++ "." ++ k,n)

noncomputable def wire (v : Value) : Option (String × String × Names) := do
  let xs ← obj v ["id","pins","net_labels"]
  let [net] ← names (← xs.lookup "net_labels") | none
  let pins ← names (← xs.lookup "pins")
  guard (!pins.isEmpty)
  return (← get xs "id",net,pins)

noncomputable def generated (net : String × Value) : Option String := do
  let (name,v) := net
  let xs ← obj v (if name == "GND" then ["origin","spice_ground"] else ["origin"])
  guard (get xs "origin" == some "generated")
  if name == "GND" then
    let .yes ← xs.lookup "spice_ground" | none
  return name

noncomputable def portsOf (xs : Fields) : Option (List Diagram.Pin) := do
  let src ← obj (← xs.lookup "source") ["kind","logic_units","sequential_ports"]
  guard (get src "kind" == some "generated")
  let .obj [] ← src.lookup "logic_units" | none
  (← list (← src.lookup "sequential_ports")).mapM port

noncomputable def settings (xs : Fields) : Option Unit := do
  guard (get xs "ir_version" == some "schematic-ir/1.0" &&
    get xs "read_status" == some "born-digital")
  let interp ← obj (← xs.lookup "interpretation") ["detected_families","crossing_convention"]
  guard (get interp "crossing_convention" == some "unknown")
  let [.str "unknown"] ← list (← interp.lookup "detected_families") | none
  let req ← obj (← xs.lookup "render_request") ["preset","backend","crossing_compatibility"]
  let _ ← req.mapM (fun x => text x.2)
  let .arr [] ← xs.lookup "uncertainties" | none
  return ()

def sameWiring (nets expected : Names) (drawn pinMap : Pins.Pairs) :=
  (Scaled.index Scaled.code (drawn.map Prod.fst)).2 &&
  Scaled.fastSet Scaled.code nets expected &&
  Scaled.fastSet (fun x => Scaled.code x.1) drawn pinMap

theorem wires (nets expected : Names) (drawn pinMap : Pins.Pairs) :
    sameWiring nets expected drawn pinMap =
    (distinct (drawn.map Prod.fst) && equalSet nets expected && equalSet drawn pinMap) := by
  rw [sameWiring,Scaled.dedup,Scaled.sets,Scaled.sets]

-- The observation wires and net declarations are redundant with the
-- terminals. Check the complete pin-to-label relation before reducing to Sheet.
noncomputable def connected (xs : Fields) (ports : List Diagram.Pin) (parts : List Diagram.Chip) : Option Unit := do
  let obs ← obj (← xs.lookup "observations") ["wires","crossings"]
  let .arr [] ← obs.lookup "crossings" | none
  let wires ← (← list (← obs.lookup "wires")).mapM wire
  let nets ← (← fields (← xs.lookup "nets")).mapM generated
  let pinMap := (← parts.mapM chipPins).join
  let drawn := wires.bind fun (_,n,ps) => ps.map (·,n)
  guard (distinct (parts.map Diagram.chipName) && distinct (wires.map Prod.fst) &&
    distinct (wires.map (·.2.1)) &&
    sameWiring nets (pinMap.map Prod.snd ++ ports.map (·.2.2)) drawn pinMap)

noncomputable def sheet (v : Value) : Option Diagram.Sheet := do
  let xs ← obj v ["ir_version","document_id","read_status","source","interpretation","components",
    "nets","observations","uncertainties","render_request"]
  settings xs
  let ports ← portsOf xs
  let parts ← (← list (← xs.lookup "components")).mapM chip
  connected xs ports parts
  return (← get xs "document_id",ports,parts)
end Artifact
