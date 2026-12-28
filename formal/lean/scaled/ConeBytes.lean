import Lean
import Validation

namespace ConeBytes
open Lean HDL

-- A single List.cons chain can overflow Lean's expression comparison
-- before the lexer runs. The kernel joins these literals before lexing.
def joinBytes (chunks : List Bytes) : Bytes := chunks.join

def quoteBytes (bs : Bytes) : Expr := Id.run do
  let mut chunks := []
  let mut rest := bs
  for _ in [:(bs.length + 255) / 256] do
    chunks := rest.take 256 :: chunks
    rest := rest.drop 256
  return mkApp (mkConst ``joinBytes) (toExpr chunks.reverse)

-- Used by readBundleFiles for both the generated file and the reference.
instance (priority := high) : ToExpr Bytes := ⟨quoteBytes, toTypeExpr (List Nat)⟩
end ConeBytes
