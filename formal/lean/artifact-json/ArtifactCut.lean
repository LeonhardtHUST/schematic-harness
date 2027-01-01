import ParseStep
namespace SVProof
open HDL SV Lean ParseStep
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000
set_option synthInstance.maxSize 20000

def frozen : SV.Bundle := readSVFiles

-- The witness is untrusted. bodyRun checks its complete parse before
-- cutBody can reuse the original machine and its register list.
elab "readBody" : term => do
  let bytes ← IO.FS.readBinFile "source.sv"
  let hints ← IO.FS.readFile "hints.json"
  let ir ← IO.FS.readFile "sequential.json"
  let params ← IO.FS.readFile "parameters.json"
  let .ok b := SV.read (bytes.data.toList.map UInt8.toNat) hints ir params | throwError "bad SV"
  let some (x,[]) := (body (config b) HDL.fuel).run (tokens b) | throwError "bad body"
  return toExpr x

noncomputable def foundBody : ParseStep.Body := readBody

theorem cutBody : separate (config frozen).1 foundBody = some (parsed frozen) := by
  checkCut (parsed frozen)

theorem bodyRun : (body (config frozen) fuel).run (tokens frozen) = some (foundBody,[]) := by
  artifactEq

theorem parse : (parser (config frozen) fuel).run (tokens frozen) = some (parsed frozen,[]) := by
  exact ParseStep.checked bodyRun cutBody

end SVProof
