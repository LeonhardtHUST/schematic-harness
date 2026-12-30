import Exchange
namespace Exchange.Original
open HDL Pins
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- Only free-form attribution and notes are hints. They are encoded as
-- strings and checked along with the complete electrical record.
abbrev Notes := String × String × Names
abbrev Files := String × String × String × Notes

open Lean in
def notes (raw : String) : Except String Notes := do
  let root ← Json.parse raw
  let source ← root.getObjVal? "source"
  let info ← root.getObjVal? "interpretation"
  return (← (← source.getObjVal? "url").getStr?,
    ← (← source.getObjVal? "reference").getStr?, ← fromJson? (← info.getObjVal? "notes"))

open Lean in
elab "readOriginal" : term => do
  let ir ← IO.FS.readFile "input.ir.json"
  let contract ← IO.FS.readFile "interface.json"
  let ids ← IO.FS.readFile "identity.json"
  let .ok text := notes ir | throwError "missing schematic notes"
  return toExpr (ir,contract,ids,text)

def files : Files := readOriginal

private def stringsAt (pad : String) (xs : Names) := list pad (xs.map str)
private def mapAt (pad : String) (m : Pairs) := obj pad (m.map fun (k,v) => (k,str v))

-- Each five-row record supplies the numbers, roles and nets of exactly
-- one package. Signals precede supply pins in the observation order.
def components : Rows → Option (List Chunks × Pairs)
  | [] => some ([],[])
  | info::pins::power::required::units::rest => do
    let [id,kind,cls,value,family] := info | none
    let mapping ← pairs units
    guard (mapping == quad.bind roles)
    let signals ← pairs pins
    let supply ← pairs power
    let layout := quad.map fun (letter,ps) =>
      (letter,mapAt "        " (["A","B","Y"].zip ps))
    let item := obj "    " [
      ("id",str id),("type",str kind),("value",str value),
      ("device_kind",str family),("device_class",str cls),
      ("terminals",mapAt "      " signals),("power_unit_connections",mapAt "      " supply),
      ("required_supply_pins",stringsAt "      " required),
      ("package_units",obj "      " layout)]
    let (parts,connections) ← components rest
    let attached := (signals ++ supply).map fun (pin,net) => (id ++ "." ++ pin,net)
    return (item::parts,attached ++ connections)
  | _ => none

def observation (pins : Pairs) (net : String) : Chunks :=
  let attached := (pins.filter fun p => p.2 == net).map Prod.fst
  obj "      " [("id",str ("w_" ++ String.mk (net.data.map Char.toLower))),("pins",stringsAt "        " attached),
    ("net_labels",stringsAt "        " [net])]

def schematic (rows : Rows) (text : Notes) : Option Chunks := do
  let _::_::_::_::nets::_::_::parts := rows | none
  let (chips,pins) ← components parts
  guard (nets == networks.map Prod.fst && pins.length == 42 && distinct (pins.map Prod.fst))
  let declared := nets.map fun name =>
    (name,obj "    " ([("origin",str "generated")] ++
      (if name == "GND" then [("spice_ground",["true"])] else [])))
  let (url,ref,lines) := text
  let source := obj "  " [("kind",str "generated"),("url",str url),("reference",str ref)]
  let info := obj "  " [("detected_families",stringsAt "    " ["unknown"]),
    ("crossing_convention",str "unknown"),("convention_verified",["false"]),
    ("notes",stringsAt "    " lines)]
  let seen := obj "  " [("wires",list "    " (nets.map (observation pins))),("crossings",["[]"])]
  let request := mapAt "  " [("preset","default"),("backend","auto"),("crossing_compatibility","standard")]
  return obj "" [("ir_version",str "schematic-ir/1.0"),("document_id",str "nand-full-adder"),
    ("read_status",str "born-digital"),("source",source),("interpretation",info),
    ("components",list "  " chips),("nets",obj "  " declared),("observations",seen),
    ("uncertainties",["[]"]),("render_request",request)] ++ ["\n"]

def contract (rows : Rows) : Option Chunks := do
  let [name,gnd,vcc]::ins::outs::unused::_::[]::labels::_ := rows | none
  let ports ← pairs labels
  guard (equalSet ports ((ins ++ outs).map fun s => (s,s)))
  let inlineList := fun xs : Names => ["["] ++ (xs.map quoted).intersperse ", " ++ ["]"]
  return obj "" [("module",str name),("inputs",inlineList ins),("outputs",inlineList outs),
    ("ground",str gnd),("power",str vcc),("unused",inlineList unused)] ++ ["\n"]

def identity : Chunks :=
  let chips := packages.map fun (component,id) => obj "    " [
    ("id",str id),("sheetInstanceId",str "sheet-1"),("componentId",str component),
    ("population",str "fitted"),("hiddenSupplyPins",["[]"])]
  let nets := networks.map fun (name,id) => mapAt "    " [("id",id),("name",name)]
  obj "" [("projectId",str "schematic-harness"),("designId",str "nand-full-adder"),
    ("revision",str "1"),("irSha256",str irSha),("interfaceSha256",str interfaceSha),
    ("packages",list "  " chips),("nets",list "  " nets)] ++ ["\n"]

def agrees (made : Option Chunks) (text : String) : Bool :=
  match made with
  | none => false
  | some cs => spells cs text.data

def describes (made : Option Chunks) (text : String) :=
  ∃ cs, made = some cs ∧ cs.bind String.data = text.data

theorem exact (made : Option Chunks) (text : String) (h : agrees made text = true) :
    describes made text := by
  cases made with
  | none => contradiction
  | some cs => exact ⟨cs,rfl,exactText _ _ h⟩

theorem description : agrees (schematic board.2 files.2.2.2) files.1 = true := by decide
theorem ports : agrees (contract board.2) files.2.1 = true := by decide
theorem author : spells identity files.2.2.1.data = true := by decide

theorem bound :
    describes (schematic board.2 files.2.2.2) files.1 ∧
    describes (contract board.2) files.2.1 ∧
    identity.bind String.data = files.2.2.1.data ∧
    describes (render board.2) logical ∧ Pins.Bound board UserCircuit.frozen :=
  ⟨exact _ _ description, exact _ _ ports, exactText _ _ author, Exchange.bound⟩

-- State the result on circuit solutions, independently of the emitter
-- and of the two-state syntax used in the majority reference.
def addition (s v : Values) :=
  (v "SUM").toNat + 2 * (v "COUT").toNat = (s "A").toNat + (s "B").toNat + (s "CIN").toNat

def Adds (m : HDL.Module) :=
  (∀ s, ∃ v, Solution m s v) ∧ ∀ s v, Solution m s v → addition s v

private theorem arithmeticBits (a b c : Bool) :
    (Bool.xor (Bool.xor a b) c).toNat +
      2 * ((a && b) || (a && c) || (b && c)).toNat = a.toNat + b.toNat + c.toNat := by
  cases a <;> cases b <;> cases c <;> rfl

private def actual := UserCircuit.frozen.2.2.1
private def majority := UserCircuit.frozen.2.2.2.getD actual
private theorem refPresent : UserCircuit.frozen.2.2.2 = some majority := rfl

private theorem transferAddition (a b : HDL.Module) (eq : Equivalent a b)
    (sum : "SUM" ∈ outputs a) (carry : "COUT" ∈ outputs a) : Adds a ↔ Adds b := by
  have agree := eq.2.2.2.2
  constructor
  · intro ha
    refine ⟨eq.2.2.2.1,?_⟩
    intro s v hv
    obtain ⟨w,hw⟩ := ha.1 s
    have same := agree s w v hw hv
    unfold addition
    rw [← same _ sum,← same _ carry]
    exact ha.2 s w hw
  · intro hb
    refine ⟨eq.2.2.1,?_⟩
    intro s v hv
    obtain ⟨w,hw⟩ := hb.1 s
    have same := agree s v w hv hw
    unfold addition
    rw [same _ sum,same _ carry]
    exact hb.2 s w hw

private theorem majorityAdds : Adds (HDL.source majority) := by
  have ok : certified (HDL.source majority) (schedule majority) = true := by decide
  refine ⟨fun s => ⟨_,total _ _ ok s⟩,?_⟩
  intro s v hv
  have unique := uniqueOutputs _ _ ok s v hv
  unfold addition
  rw [← unique "SUM" (found _ _ (by decide)),← unique "COUT" (found _ _ (by decide))]
  exact arithmeticBits (s "A") (s "B") (s "CIN")

theorem arithmetic :
    ∃ r m, UserCircuit.frozen.2.2.2 = some r ∧ Valid r ∧
      Pins.extract board.2 = some m ∧ Adds (HDL.source r) ∧
      Adds (HDL.source UserCircuit.frozen.2.2.1) ∧ Adds m := by
  have h : WithReference actual UserCircuit.frozen.2.2.2 := Pins.bound.2.2.1.2.2
  rw [refPresent] at h
  have verified : Valid majority ∧ Equivalent (HDL.source majority) (HDL.source actual) := h
  have emitted := (transferAddition _ _ verified.2
    (found _ _ (by decide)) (found _ _ (by decide))).mp majorityAdds
  obtain ⟨m,got,eq⟩ := Pins.bound.2.2.2
  have member (name : String) (inHDL : name ∈ outputs (HDL.source UserCircuit.frozen.2.2.1)) :
      name ∈ outputs m := found _ _ (each (both eq.2.1).2 _ inHDL)
  exact ⟨majority,m,refPresent,verified.1,got,majorityAdds,emitted,
    (transferAddition _ _ eq (member _ (found _ _ (by decide)))
      (member _ (found _ _ (by decide)))).mpr emitted⟩
end Exchange.Original
