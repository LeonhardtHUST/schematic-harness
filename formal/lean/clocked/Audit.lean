import Clocked

open Lean Clocked
namespace Audit

def expectedDff := ∀ (q : Bool) (i : Input), dff q i = dffSpec q i
def expectedDffTrace := ∀ (q : Bool) (inputs : List Input),
    trace dff id q inputs = trace dffSpec id q inputs
def expectedCounter := ∀ (q : Bits) (i : Input),
    unsigned (count q i) = countSpec (unsigned q) i
def expectedCounterTrace := ∀ (q : Bits) (inputs : List Input),
    trace count unsigned q inputs = trace countSpec id (unsigned q) inputs

run_cmd do
  for (name, target) in [(``dffStep,``expectedDff), (``dffTrace,``expectedDffTrace),
                         (``countStep,``expectedCounter), (``countTrace,``expectedCounterTrace)] do
    let .thmInfo th ← getConstInfo name | throwError "not a theorem: {name}"
    let expected ← getConstInfoDefn target
    unless th.type == expected.value do throwError "wrong target: {name}"

-- Compare the actual input texts too. Equal decoded programs alone are not
-- enough to bind an imported proof object to the two files in this run.
theorem binding : artifact = loadRTL := rfl

#print axioms Clocked.refine
#print axioms dffStep
#print axioms dffTrace
#print axioms countStep
#print axioms countTrace
#print axioms binding
end Audit
