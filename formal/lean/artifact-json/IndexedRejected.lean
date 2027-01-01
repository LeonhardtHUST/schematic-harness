import ArtifactProof

namespace IndexedRejected
open DiagramProof
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- This uses the actual W=16 channels, wire map and extracted gate rows.
-- Replace the last register's D input while keeping the HDL unchanged.
noncomputable def wrong := (hints.1.1.map fun c =>
  if c.2.2 == "D32" then (c.2.1,"D31") else c.2) ++ targets

theorem crossed : frozen.order.mapM (Diagram.driver frozen.wires wrong hints.2.1.join) =
    none := by
  rw [← ConeLookup.mapEq (sameDriver _ _ _)]
  artifactEq

def a : Pins.Gate := ⟨"first","not",["x"],"Aa"⟩
def b : Pins.Gate := ⟨"other","not",["y"],"BB"⟩
def copy : Pins.Gate := ⟨"last","not",["z"],"Aa"⟩

theorem collision : Scaled.code a.net = Scaled.code b.net := by temporalEq
theorem absent : findGate [b] a.net = none := by temporalEq
theorem firstMatch : findGate [b,a,copy] a.net = some a := by temporalEq
theorem overlap : Wide.disjoint ["U1.1","U17.2"] ["U17.2","U2.1"] = false := by temporalEq
theorem repeatedKey : Wide.Render.ok 9 (.obj [("id",.str "U1"),("id",.str "U2")]) =
    false := by temporalEq
theorem tooDeep : Wide.Render.ok 1 (.arr [.str "a"]) = false := by temporalEq

#print axioms crossed
#print axioms collision
#print axioms absent
#print axioms firstMatch
#print axioms overlap
#print axioms repeatedKey
#print axioms tooDeep
end IndexedRejected
