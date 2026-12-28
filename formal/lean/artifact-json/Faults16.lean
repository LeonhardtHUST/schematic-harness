import ArtifactProof

namespace Faults16
open Wide HDL
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def wrongInput (p : String × String) :=
  if p == ("U17.2","D32") then ("U17.2","D31") else p

def swapPins (p : String × String) :=
  if p.1 == "U47.2" then ("U47.10",p.2)
  else if p.1 == "U47.10" then ("U47.2",p.2)
  else p

-- Use exactly the pin table of the checked board, including the last package.
theorem unchanged : subset drawn pinMap.join = true := by
  rw [← Scaled.inclusion (fun p => Scaled.code p.1)]
  exact first

theorem crossedInput : subset (drawn.map wrongInput) pinMap.join = false := by
  rw [← Scaled.inclusion (fun p => Scaled.code p.1)]
  temporalEq

theorem crossedWires : subset (drawn.map swapPins) pinMap.join = false := by
  rw [← Scaled.inclusion (fun p => Scaled.code p.1)]
  temporalEq

#print axioms unchanged
#print axioms crossedInput
#print axioms crossedWires
end Faults16
