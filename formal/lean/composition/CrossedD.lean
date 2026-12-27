import ReadComposition

open HDL SV Composition
namespace CrossedD
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def b : Candidate := readComposition
def m := expand b.parsed
def q : Q := [false,false,false,false]
def es : List Event := [(some true,true,fun x => x == "data_1")]
def expected := Sequential.trace (step m.1 b.left) q es
def actual := Sequential.trace (step b.graph.1 b.right) q es
-- Stage two must see the previous Q of stage one, even when its own
-- combinational input is changing on this edge.
theorem previous : expected = [([true,false,false,false],[false,false])] := rfl
theorem bypass : actual = [([true,false,true,false],[true,false])] := rfl
theorem rejected : ¬ Composition.Verified b := by
  intro h
  have valid : History b.parsed q es expected :=
    (Composition.traces b.parsed b.left rfl rfl q es expected).mpr rfl
  have diff : expected = actual := (h.2.2.2.2.2.2.2.2 q es expected).mp valid
  rw [previous,bypass] at diff
  contradiction

#print axioms rejected
end CrossedD
