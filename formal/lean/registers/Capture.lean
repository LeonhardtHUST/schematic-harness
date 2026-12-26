import GateDecoder
import Bank

open Lean Lowering Bank Sequential
namespace Capture

def bus (name direction : String) (indices : List Nat) : Json :=
  let bit := fun n => Json.mkObj [("index", toJson n), ("name", .str (name ++ "_" ++ toString n))]
  let pins := if indices.isEmpty then
    [Json.mkObj [("index", .null), ("name", .str name)]]
    else indices.map bit
  Json.mkObj [("name", .str name), ("direction", .str direction),
    ("left", toJson indices.head?), ("right", toJson indices.getLast?),
    ("width", toJson pins.length), ("bits", toJson pins)]

-- Independent N-package decoder. Only the numbered connections determine
-- the model. No JS role annotations or pass/fail flags are taken on trust.
def chip (g : Check.Source) (part : Json) (i : Nat) (last : Bool) : Except String (List Cell) := do
  let id := "U" ++ toString (i+1)
  unless (← part.getObjVal? "value") == .str "SN74HC74N" &&
    (← part.getObjVal? "id") == .str id do throw "package mismatch"
  let pins ← part.getObjVal? "terminals"
  let net := fun (pin : Nat) => do (← pins.getObjVal? (toString pin)).getStr?
  let must := fun (pin : Nat) (wire : String) => do
    unless (← net pin) == wire do throw (id ++ "." ++ toString pin ++ " expected " ++ wire)
  let spare := fun (pin : Nat) => must pin ("$nc_" ++ id ++ "_" ++ toString pin)
  let control := fun (pin : Nat) => do
    let name ← net pin
    unless name == "VCC" || name == "rst_n" do throw "invalid async control"
    return name == "rst_n"
  let cell := fun (q d clk preset clear : Nat) => do
    must clk "clk"
    let qid ← Check.lookup g.inputs (← net q)
    let did ← Check.lookup g.original (← net d)
    return (qid,did,← control preset,← control clear)
  must 7 "GND"
  must 14 "VCC"
  spare 6
  spare 8
  let a ← cell 5 2 3 4 1
  if last then
    spare 9
    must 10 "VCC"
    must 11 "GND"
    must 12 "GND"
    must 13 "VCC"
    return [a]
  else
    return [a,← cell 9 12 11 10 13]

def decode (w : Nat) (parameters source physical : String) : Except String Design := do
  let ir ← Json.parse source
  let board ← Json.parse physical
  let params ← Json.parse parameters
  unless w > 0 && params == Json.mkObj [("W",toJson w),("HI",toJson (w+1))] do throw "width mismatch"
  let asc := List.range w
  let data := asc.map (· + 2)
  let q := asc.reverse
  let stage := q.map (· + 4)
  let ports := [bus "clk" "input" [],bus "rst_n" "input" [],bus "en" "input" [],
    bus "data" "input" data,bus "q" "output" q,bus "tag" "output" []]
  let state := [bus "q" "state" q,bus "tag" "state" [],bus "stage" "state" stage]
  unless (← ir.getObjVal? "ir_version") == .str "sequential-vector/1.0" &&
    (← ir.getObjVal? "ports") == toJson ports &&
    (← ir.getObjVal? "state") == toJson state do throw "state range mismatch"
  let core ← ir.getObjVal? "core"
  let logic ← core.getObjVal? "logic"
  let names := fun (p : String) (xs : List Nat) => xs.map (fun i => p ++ toString i)
  let ys := names "q_" q ++ ["tag"]
  let qs := names "__reg_" (List.range (w+1)) ++ names "stage_" stage
  let order := ["clk","rst_n","en"] ++ names "data_" data ++ ys
  unless (← core.getObjVal? "ir_version") == .str "sequential-ir/1.0" &&
    (← core.getObjVal? "portOrder") == toJson order &&
    (← logic.getObjVal? "module") == .str "capture" &&
    (← core.getObjVal? "clock") == Json.mkObj [("name",.str "clk"),("edge",.str "posedge")] &&
    (← core.getObjVal? "reset") == Json.mkObj [("name",.str "rst_n"),("active",toJson 0),
      ("kind",.str "async")] do throw "control mismatch"
  let regs ← (← core.getObjVal? "registers").getArr?
  unless (← Check.namesOf regs "name") == qs do throw "Q mismatch"
  let ds ← Check.namesOf regs "next"
  let graph ← Check.decodeSource logic
  let roots := ds ++ ys
  unless graph.inputs == (["en"] ++ names "data_" data ++ qs).reverse &&
    graph.outputs.length == roots.length && roots.eraseDups.length == roots.length
    do throw "interface mismatch"
  let root := fun name => do
    let i ← Check.lookup graph.outputs name
    let some wire := graph.roots.get? i | throw "missing driver"
    return wire
  let mut bits := []
  for reg in regs do
    let src ← Check.lookup graph.inputs (← (← reg.getObjVal? "name").getStr?)
    let d ← root (← (← reg.getObjVal? "next").getStr?)
    let reset ← (← reg.getObjVal? "reset").getNat?
    unless reset == (if bits.length ≤ w then 0 else 1) do throw "wrong reset bits"
    bits := bits ++ [(src,d,reset==1)]
  unless (← board.getObjVal? "module") == .str "capture" &&
    (← board.getObjVal? "format") == .str "register-bank/1.0" do throw "wrong register bank"
  let packages ← (← board.getObjVal? "components").getArr?
  unless packages.size == w+1 do throw "wrong number of packages"
  let mut cells := []
  for part in packages, i in [:packages.size] do
    cells := cells ++ (← chip graph part i (i==w))
  return (graph.code,← ys.mapM root,bits,cells)

abbrev Bundle := (String × String × String × String) × Design

def load (w : Nat) : IO Bundle := do
  let base := "W" ++ toString w ++ "/"
  let p ← IO.FS.readFile (base ++ "parameters.json")
  let ir ← IO.FS.readFile (base ++ "sequential.json")
  let pins ← IO.FS.readFile (base ++ "registers.json")
  let sv ← IO.FS.readFile (base ++ "registers.sv")
  match decode w p ir pins with
  | .ok g => return ((p,ir,pins,sv),g)
  | .error e => throw (IO.userError ("capture: " ++ e))

elab "readCapture" : term => do
  let input ← IO.FS.readFile "capture.sv"
  let a ← load 1
  let b ← load 3
  let c ← load 8
  return toExpr (input,a,b,c)

def frozen : String × Bundle × Bundle × Bundle := readCapture
def w1 := frozen.2.1.2
def w3 := frozen.2.2.1.2
def w8 := frozen.2.2.2.2

set_option maxRecDepth 32768
set_option maxHeartbeats 4000000
theorem oneBit : conforms w1 := by unfold conforms; decide
theorem threeBits : conforms w3 := by unfold conforms; decide
theorem eightBits : conforms w8 := by unfold conforms; decide

-- Independent old-value specification. The decoder above fixes addresses:
-- stage, tag, q, data, en in reverse significance. All other addresses may
-- have arbitrary initial values. Include both the D and observation functions.
def drivers (g : Design) (s : State Nat) :=
  let values := run g.1 s
  (g.2.2.1.map (fun b => values b.2.1),g.2.1.map values)

def mux (en a b : Bool) := (en && a) || (!en && b)
def expected (w : Nat) (s : State Nat) (op : Bool → Bool → Bool → Bool) :=
  let indices := List.range w
  let en := s (3*w+1)
  let first := fun i => s (w-1-i)
  let second := fun i => s (2*w-i)
  let input := fun i => s (3*w-i)
  (indices.map (fun i => op en (first i) (second i)) ++ [en] ++
   indices.map (fun i => op en (input i) (first i)),indices.map second ++ [s w])

def select (en a b : Bool) := if en then a else b

theorem function (w : Nat) (s : State Nat) : expected w s mux = expected w s select := by
  have h : ∀ en a b, mux en a b = select en a b := by
    intro en a b
    cases en <;> cases a <;> cases b <;> rfl
  have mapped : ∀ (xs : List Nat) (a b : Nat → Bool),
      xs.map (fun i => mux (s (3*w+1)) (a i) (b i)) =
      xs.map (fun i => select (s (3*w+1)) (a i) (b i)) := by
    intro xs a b
    induction xs with
    | nil => rfl
    | cons i xs ih => rw [List.map,List.map,h,ih]
  unfold expected
  dsimp only
  rw [mapped,mapped]

theorem contract (s : State Nat) :
    drivers w1 s = expected 1 s select ∧
    drivers w3 s = expected 3 s select ∧
    drivers w8 s = expected 8 s select := by
  rw [← function,← function,← function]
  exact ⟨rfl,rfl,rfl⟩

theorem allTraces (q : Q) (es : List Event) :
    trace (physical w1) q es = trace (logical w1) q es ∧
    trace (physical w3) q es = trace (logical w3) q es ∧
    trace (physical w8) q es = trace (logical w8) q es :=
  ⟨Bank.traces _ oneBit q es,Bank.traces _ threeBits q es,Bank.traces _ eightBits q es⟩
end Capture
