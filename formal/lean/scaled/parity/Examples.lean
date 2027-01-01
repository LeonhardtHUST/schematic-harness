import ConeParity

namespace Parity
open HDL

private def x := Term.ref "Aa"
private def y := Term.ref "BB"
private def z := Term.ref "Z"

-- Both names share a bucket. Removing one must keep the other.
example : Scaled.code "Aa" = Scaled.code "BB" := rfl
example : same x y = false := rfl
example : same (.bin 7 x y) x = false := rfl
example : same (.bin 7 x (.bin 7 y x)) y = true := rfl
example : same (.bin 7 (.bin 7 x y) z) (.bin 7 z (.bin 7 y x)) = true := rfl
example : same (.bin 7 x x) (.bit false) = true := rfl
example : same (.bin 7 x (.inv x)) (.bit true) = true := rfl
example : same (.inv x) (.bin 7 (.bit true) x) = true := rfl
example : same (.inv x) x = false := rfl

-- The original collector still rejects unsupported terms.
example : affine (.bin 3 x y) (.bin 3 x y) = false := rfl
example : same (.bin 7 x (.bin 5 y y)) (.bin 7 x y) = false := rfl
example : same (.bin 8 x y) (.bin 7 x y) = false := rfl
example : same (.mux x y y) y = false := rfl

private def gated := Term.bin 3 z (.bin 7 x y)
private def distributed := Term.bin 7 (.bin 3 y z) (.bin 3 z x)

example : same gated distributed = true := rfl
example : same distributed (.bin 3 (.bin 7 y x) z) = true := rfl
example : same (.bin 3 z (.inv x)) (.bin 7 z (.bin 3 x z)) = true := rfl
example : same (.bin 3 z (.bit true)) z = true := rfl
example : same (.bin 3 z (.bit false)) (.bit false) = true := rfl

-- The first omission only fails with the enable high. Leaving y
-- ungated passes that branch but fails with the enable low.
example : same gated (.bin 3 z x) = false := rfl
example : same gated (.bin 7 (.bin 3 x z) y) = false := rfl
example : same (.bin 3 x z) (.bin 3 y z) = false := rfl
example : same (.bin 3 z x) (.bin 3 z y) = false := rfl
example : same (.bin 3 z (.bin 3 x y)) (.bin 3 z (.bin 3 x y)) = false := rfl
example : same distributed distributed = false := rfl
end Parity
