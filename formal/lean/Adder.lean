import Lean

open Lean

-- M0 is a decoder for the three-package fixture, not a general IR importer.
abbrev Graph := List (Nat × Nat) × Nat × Nat
def slot (names : List String) (net : String) : Nat :=
  (names.takeWhile (fun s => s != net)).length

def decode (source : String) : Except String Graph := do
  let doc ← Json.parse source
  unless (← doc.getObjVal? "ir_version") == .str "schematic-ir/1.0" do
    throw "unexpected IR version"
  let chips ← (← doc.getObjVal? "components").getArr?
  unless chips.size == 3 do throw "expected three packages"
  let mut names := ["GND", "VCC", "A", "B", "CIN"]
  let mut gates := []
  for id in ["U1", "U2", "U3"] do
    let some chip := chips.find? (fun c => c.getObjValD "id" == .str id)
      | throw s!"missing {id}"
    unless (← chip.getObjVal? "value") == .str "SN74HC00N" &&
           (← chip.getObjVal? "type") == .str "logic_basic.nand" do
      throw s!"unsupported device {id}"
    let power := Json.mkObj [("7", .str "GND"), ("14", .str "VCC")]
    unless (← chip.getObjVal? "power_unit_connections") == power do
      throw s!"bad supply {id}"
    let pins ← chip.getObjVal? "terminals"
    let units ← chip.getObjVal? "package_units"
    let mut expected := []
    let mut terminals := []
    for (unit, a, b, y) in [("A","1","2","3"), ("B","4","5","6"),
                             ("C","9","10","8"), ("D","12","13","11")] do
      expected := (unit, Json.mkObj [("A", .str a), ("B", .str b), ("Y", .str y)]) :: expected
      let left ← (← pins.getObjVal? a).getStr?
      let right ← (← pins.getObjVal? b).getStr?
      let out ← (← pins.getObjVal? y).getStr?
      terminals := [(a, Json.str left), (b, .str right), (y, .str out)] ++ terminals
      unless names.contains left && names.contains right do
        throw s!"unknown or forward reference at {id}{unit}"
      if out.isEmpty || names.contains out then throw s!"bad driver {out}"
      gates := gates ++ [(slot names left, slot names right)]
      names := names ++ [out]
    unless units == Json.mkObj expected && pins == Json.mkObj terminals do
      throw s!"invalid pin map {id}"
  unless names.contains "SUM" && names.contains "COUT" &&
         names.drop 14 == ["NC1","NC2","NC3"] do throw "invalid output names"
  return (gates, slot names "SUM", slot names "COUT")

-- Only closed data reaches the proof. The JSON decoder is trusted.
elab "readAdder" : term => do
  let source ← IO.FS.readFile "input.ir.json"
  match decode source with
  | .ok graph => return toExpr graph
  | .error msg => throwError "adder decode: {msg}"

def candidate : Graph := readAdder

def simulate (g : Graph) (a b cin : Bool) : Option (Bool × Bool) := do
  let mut wires := [false, true, a, b, cin]
  for (l, r) in g.1 do
    let x ← wires.get? l
    let y ← wires.get? r
    wires := wires ++ [!(x && y)]
  return (← wires.get? g.2.1, ← wires.get? g.2.2)

def spec (a b cin : Bool) : Bool × Bool :=
  let n := a.toNat + b.toNat + cin.toNat
  (n % 2 == 1, n / 2 == 1)

theorem fullAdder (a b cin : Bool) :
    simulate candidate a b cin = some (spec a b cin) := by
  cases a <;> cases b <;> cases cin <;> decide

theorem unusedGrounded :
    candidate.1.drop 9 = [(0,0), (0,0), (0,0)] := by decide

#print axioms fullAdder
#print axioms unusedGrounded
