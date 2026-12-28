import ArtifactSections
import DiagramProof

namespace Wide
open Lean HDL Artifact

set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

noncomputable def board := DiagramProof.frozen.sheet
noncomputable def ports := board.2.1
noncomputable def chips := board.2.2

abbrev Wire := String × String × Names
def readWires (s : String) : Except String (List Wire) := do
  let obs ← (← Json.parse s).getObjVal? "observations"
  let ws ← (← obs.getObjVal? "wires").getArr?
  ws.toList.mapM fun w => do
    let [name] := (← (← w.getObjVal? "net_labels").getArr?).toList | throw "labels"
    let pins ← (← (← w.getObjVal? "pins").getArr?).toList.mapM Json.getStr?
    return (← HDL.text w "id",← name.getStr?,pins)

elab "wireData" : term => do
  let .ok ws := readWires (← IO.FS.readFile "diagram.json") | throwError "wire hints"
  return toExpr ws

noncomputable def ws : List Wire := wireData
noncomputable def drawn := ws.bind fun (_,n,ps) => ps.map (·,n)
noncomputable def netFields := (fields.lookup "nets" >>= Artifact.fields).getD []
noncomputable def nets := netFields.map Prod.fst
noncomputable def pinMap := (chips.mapM chipPins).getD []
noncomputable def expected := pinMap.join.map Prod.snd ++ ports.map (·.2.2)

theorem add {a b : Bool} (h : a = true) (j : b = true) : (a && b) = true := by
  rw [h,j]; rfl

theorem distinctPins : (Scaled.index Scaled.code (drawn.map Prod.fst)).2 = true := by temporalEq
theorem declared : Scaled.fastSet Scaled.code nets expected = true := by temporalEq
theorem first : Scaled.included (fun x => Scaled.code x.1) drawn pinMap.join = true := by temporalEq
theorem second : Scaled.included (fun x => Scaled.code x.1) pinMap.join drawn = true := by temporalEq
theorem wireEq : sameWiring nets expected drawn pinMap.join = true :=
  add (add distinctPins declared) (add first second)

theorem relation : (distinct (chips.map Diagram.chipName) && distinct (ws.map Prod.fst) &&
    distinct (ws.map (·.2.1)) && sameWiring nets expected drawn pinMap.join) = true := by
  apply add _ wireEq
  rw [← Scaled.dedup,← Scaled.dedup,← Scaled.dedup]
  temporalEq

theorem via {α β : Type} {x : Option α} {k : α → Option β} {t : Option β}
    (w : α) (h : x = some w) (next : k w = t) : (x >>= k) = t := by
  rw [h]; exact next

noncomputable def obs := (fields.lookup "observations" >>= Artifact.fields).getD []
noncomputable def wireList := (obs.lookup "wires" >>= Artifact.list).getD []
noncomputable def chipList := (fields.lookup "components" >>= Artifact.list).getD []

theorem ok {x : Bool} (h : x = true) : (guard (x = true) : Option Unit) = some () := by
  rw [h]; rfl

theorem consistent : connected fields ports chips = some () := by
  unfold connected
  apply via (.obj obs)
  · temporalEq
  apply via obs
  · temporalEq
  apply via (.arr [])
  · temporalEq
  apply via (.arr wireList)
  · temporalEq
  apply via wireList
  · temporalEq
  apply via ws
  · temporalEq
  apply via (.obj netFields)
  · temporalEq
  apply via netFields
  · temporalEq
  apply via nets
  · temporalEq
  apply via pinMap
  · temporalEq
  exact ok relation

theorem selected : sheet doc.2.2 = some board := by
  unfold sheet
  apply via fields
  · temporalEq
  apply via ()
  · temporalEq
  apply via ports
  · temporalEq
  apply via (.arr chipList)
  · temporalEq
  apply via chipList
  · temporalEq
  apply via chips
  · temporalEq
  apply via () consistent
  temporalEq

end Wide
