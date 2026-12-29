import ConeLiterals

namespace Literals
open HDL Scaled

-- The same index bucket must still distinguish both name and polarity.
example : code "Aa" = code "BB" := rfl
private def x := Term.ref "Aa"
private def y := Term.ref "BB"
example : matchAt x y true = false := rfl
example : matchAt x (.inv x) false = false := rfl
example : matchAt (.bin 3 x y) (.bin 3 y y) true = false := rfl
example : matchAt (.bin 3 x y) (.inv (.bin 5 (.inv y) (.inv x))) true = true := rfl
example : matchAt (.bin 5 x y) (.bin 5 y (.bin 5 x x)) false = true := rfl
example : matchAt (.bin 3 x y) (.bin 5 x y) true = false := rfl
end Literals
