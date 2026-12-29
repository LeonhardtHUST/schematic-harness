import ConeActual
namespace ConeInputs
open HDL Scaled
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000
set_option synthInstance.maxSize 10000

-- The reference is mandatory in this build. Both files get the same
-- kernel-checked lexer, parser and source and decoded schedule checks.
theorem present : frozen.2.2.2 = some spec := by kernelEq
theorem specScan : scanned spec = true :=
  decide_eq_true (show lex fuel (contents spec.1) = some (spec.2.1.map ascii) by kernelEq)
theorem specParse : parsed spec = true :=
  joint (decide_eq_true (show (scalar fuel).run spec.2.1 = some (source spec,[]) by kernelEq))
    (by kernelEq)
theorem specReady : scheduled (source spec) (schedule spec) = true :=
  readyEq _ _ (by kernelEq)
theorem specDecodedReady : scheduled (decoded spec) (order spec) = true :=
  readyEq _ _ (by kernelEq)

theorem specPorts : interfaceEq (source spec) (source actual) = true := by kernelEq

private theorem combine (b : Bundle) (a : Artifact) (r : Artifact)
    (isActual : b.2.2.1 = a) (isSpec : b.2.2.2 = some r)
    (scan : scanned a = true) (parse : parsed a = true)
    (src : scheduled (source a) (schedule a) = true)
    (graph : scheduled (decoded a) (order a) = true)
    (diagram : scheduled b.2.1.1 b.2.1.2 = true)
    (ports : interfaceEq b.2.1.1 (source a) = true)
    (otherScan : scanned r = true) (otherParse : parsed r = true)
    (otherSrc : scheduled (source r) (schedule r) = true)
    (otherGraph : scheduled (decoded r) (order r) = true)
    (otherPorts : interfaceEq (source r) (source a) = true) : Scaled.base b = true := by
  unfold Scaled.base
  rw [isActual,isSpec]
  exact joint (joint scan (joint parse (joint src graph))) (joint diagram (joint ports
    (joint (joint otherScan (joint otherParse (joint otherSrc otherGraph))) otherPorts)))

theorem base : Scaled.base frozen = true :=
  combine frozen actual spec rfl ConeInputs.present sourceScan sourceParse sourceReady decodedReady
    diagramReady diagramPorts specScan specParse specReady specDecodedReady specPorts
end ConeInputs
