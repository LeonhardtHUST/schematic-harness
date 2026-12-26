import CheckDesign

open Lean Hierarchy Hierarchy.Design
namespace AuditDesign
set_option synthInstance.maxSize 20000
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

def evalGoal := ∀ (env : Env) (a : Nat) (ts : Text) (z : Nat),
  evalTail env a ts = some z → Computes env a ts z
def evalBack := ∀ {env : Env} {a : Nat} {ts : Text} {z : Nat},
  Computes env a ts z → evalTail env a ts = some z
def sizeGoal := ∀ (first n : Nat) (up : Bool), (indices first up n).length = n
def indexGoal := ∀ (first n i : Nat) (up : Bool), i < n →
  (indices first up n).get? i = some (if up then first+i else first-i)
def stepGoal := ∀ (lib : Library) (k : Nat) (job : Job) (out : Effect),
  step lib k job = some out → Rule lib k job out
def stepBack := ∀ {lib : Library} {k : Nat} {job : Job} {out : Effect},
  Rule lib k job out → step lib k job = some out
def runGoal := ∀ (lib : Library) (fuel k : Nat) (jobs : List Job) (out : Text),
  Hierarchy.run lib fuel k jobs = some out → Expands lib k jobs out
def runBack := ∀ {lib : Library} {k : Nat} {jobs : List Job} {out : Text},
  Expands lib k jobs out → ∃ n, ∀ m, Hierarchy.run lib (m+n) k jobs = some out
def certGoal := ∀ (a b : Nat) (src : HDL.Bytes) (ts : Text) (top : String)
  (p : Env) (out : Text), HDL.lex a src = some (ts.map HDL.ascii) →
  flatten b ts top p = some out → Specializes src top p out
def certBack := ∀ {src : HDL.Bytes} {top : String} {p : Env} {out : Text},
  Specializes src top p out →
  ∃ ts : Text, ∃ k n, (∀ i, HDL.lex (i+k) src = some (ts.map HDL.ascii)) ∧
    (∀ i, flatten (i+n) ts top p = some out)
def uniqueGoal := ∀ {src : HDL.Bytes} {top : String} {p : Env} {a b : Text},
  Specializes src top p a → Specializes src top p b → a = b
def rangeGoal := ∀ (id : String) (l r i : Nat),
  i < (if l ≤ r then r-l+1 else l-r+1) →
    (Packed.rangeBits id l r).get? i = some (Packed.bit id (if l ≤ r then l+i else l-i))
def laneGoal := ∀ (targets : Text) (cols : List Text) (i : Nat),
  (Packed.lanes targets cols).get? i =
    (targets.get? i).map (fun t => Packed.row t (Packed.project i cols))
def bodyGoal := ∀ (s : Packed.Signals) (n : Nat) (xs ys : Text),
  Packed.body s n xs = some ys → Packed.LowerBody s xs ys
def lowerGoal := ∀ (xs ys : Text), Packed.scalarize xs = some ys → Packed.Lowers xs ys
def chainGoal := ∀ (a : Input) (l n : Nat),
  HDL.lex l (raw a) = some ((tokens a).map HDL.ascii) →
  execute a n = some (flat a) →
  Packed.scalarize (flat a) = some (scalar a) →
  HDL.checkedTokens (candidate a) = true → Verified a
def lexicalGoal := HDL.lex HDL.fuel (raw frozen) = some ((tokens frozen).map HDL.ascii)
def expansionGoal := execute frozen HDL.fuel = some (flat frozen)
def packedGoal := Packed.scalarize (flat frozen) = some (scalar frozen)
def graphGoal := HDL.checkedTokens (candidate frozen) = true
def finalGoal := Verified frozen

run_cmd do
  for (target,goal) in [(``tailSound,``evalGoal),(``tailComplete,``evalBack),
      (``count,``sizeGoal),(``Hierarchy.index,``indexGoal),(``stepSound,``stepGoal),
      (``stepComplete,``stepBack),(``runSound,``runGoal),(``runComplete,``runBack),
      (``certify,``certGoal),(``complete,``certBack),(``unique,``uniqueGoal),
      (``Packed.rangeAt,``rangeGoal),(``Packed.laneAt,``laneGoal),
      (``Packed.bodySound,``bodyGoal),(``Packed.sound,``lowerGoal),(``chain,``chainGoal),
      (``lexical,``lexicalGoal),(``expansion,``expansionGoal),(``packedBits,``packedGoal),
      (``graph,``graphGoal),(``verified,``finalGoal)] do
    let .thmInfo th ← getConstInfo target | throwError "expected theorem {target}"
    unless th.type == (← getConstInfoDefn goal).value do throwError "wrong target: {target}"

theorem binding : frozen = readDesign := rfl

#print axioms Hierarchy.tailSound
#print axioms Hierarchy.tailComplete
#print axioms Hierarchy.count
#print axioms Hierarchy.index
#print axioms Hierarchy.stepSound
#print axioms Hierarchy.stepComplete
#print axioms Hierarchy.runSound
#print axioms Hierarchy.runComplete
#print axioms Hierarchy.certify
#print axioms Hierarchy.complete
#print axioms Hierarchy.unique
#print axioms Hierarchy.Packed.rangeAt
#print axioms Hierarchy.Packed.laneAt
#print axioms Hierarchy.Packed.bodySound
#print axioms Hierarchy.Packed.sound
#print axioms Hierarchy.Design.chain
#print axioms Hierarchy.Design.lexical
#print axioms Hierarchy.Design.expansion
#print axioms Hierarchy.Design.packedBits
#print axioms Hierarchy.Design.graph
#print axioms Hierarchy.Design.verified
#print axioms AuditDesign.binding

end AuditDesign
