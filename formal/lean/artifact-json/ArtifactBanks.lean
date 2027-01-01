import ArtifactIndexed

namespace Bank
open Diagram SV HDL
set_option maxHeartbeats 40000000
set_option maxRecDepth 65536

abbrev Result := List Channel × Names

def appendResult (a b : Option Result) : Option Result := do
  let (x,i) ← a
  let (y,j) ← b
  return (x ++ y,i ++ j)

private theorem pass {p : Option α} {f g : α → Option Result} {q : Option Result}
    (h : ∀ x, f x = appendResult (g x) q) :
    (p >>= f) = appendResult (p >>= g) q := by
  cases p with
  | none => rfl
  | some x => exact h x

-- An even prefix uses complete dual-register packages. Only the
-- remainder may exercise the spare-channel case on the last chip.
theorem join (w : Pins.Pairs) (clk rst : String) (parts : List Chip)
    (n : Nat) (xs ys : List Reg) (i : Nat) (len : xs.length = 2 * n) :
    registers w clk rst parts (xs ++ ys) i =
    appendResult (registers w clk rst parts xs i)
      (registers w clk rst parts ys (i + n)) := by
  induction n generalizing xs i with
  | zero =>
    cases xs with
    | cons => contradiction
    | nil =>
      rw [List.nil_append,registers,Nat.add_zero]
      cases registers w clk rst parts ys i <;> rfl
  | succ n ih =>
    rw [Nat.mul_succ] at len
    cases xs with
    | nil => contradiction
    | cons a xs =>
      cases xs with
      | nil => have e := Nat.succ.inj len; cases e
      | cons b xs =>
        have count : xs.length = 2 * n := Nat.succ.inj (Nat.succ.inj len)
        rw [List.cons_append,List.cons_append,registers,registers]
        iterate 6
          apply pass
          intro _
        dsimp only
        rw [ih xs (i + 1) count,show i + 1 + n = i + (n + 1) from Nat.succ_add i n]
        cases registers w clk rst parts xs (i + 1) <;>
          cases registers w clk rst parts ys (i + (n + 1)) <;> rfl

theorem halves {w : Pins.Pairs} {clk rst : String} {parts : List Chip}
    {rs : List Reg} {i : Nat} {cells : Result}
    (n : Nat)
    (len : (rs.take (2 * n)).length = 2 * n)
    (a : registers w clk rst parts (rs.take (2 * n)) i =
      some (cells.1.take (2 * n),cells.2.take (2 * n)))
    (b : registers w clk rst parts (rs.drop (2 * n)) (i + n) =
      some (cells.1.drop (2 * n),cells.2.drop (2 * n))) :
    registers w clk rst parts rs i = some cells := by
  have h := join w clk rst parts n (rs.take (2 * n)) (rs.drop (2 * n)) i len
  rw [List.take_append_drop,a,b] at h
  change registers _ _ _ _ _ _ = some (cells.1.take (2 * n) ++ cells.1.drop (2 * n),
    cells.2.take (2 * n) ++ cells.2.drop (2 * n)) at h
  rw [List.take_append_drop,List.take_append_drop] at h
  exact h

open DiagramProof
open Pins (Pairs)

-- Use the existing wire index only for Q. Each chip still checks its
-- own numbered terminals, controls and unused pins against readPart.
def indexedChannel (wires t : Pairs) (clk rst : String) (r : Reg) (d q ck pre clr : String) :
    Option Channel := do
  guard (t.lookup ck == some clk && t.lookup q == ConeLookup.get wires r.1)
  let set ← t.lookup pre
  let reset ← t.lookup clr
  guard ((set == rst && reset == "VCC") || (reset == rst && set == "VCC"))
  return (((r.1,r.2.1,set == rst),reset == rst), (r.2.1,← t.lookup d))

theorem indexedChannelEq (wires t : Pairs) (clk rst : String) (r : Reg) (d q ck pre clr : String) :
    indexedChannel wires t clk rst r d q ck pre clr = channel wires t clk rst r d q ck pre clr := by
  rw [indexedChannel,channel,ConeLookup.getEq]

def indexedRegisters (wires : Pairs) (clk rst : String) (chips : List Chip) :
    List Reg → Nat → Option (List Channel × Names)
  | [], _ => some ([],[])
  | a :: rest, i => do
    let p ← chips.find? (fun p => chipName p == "U" ++ toString i)
    let t ← readPart p
    let x ← indexedChannel wires t clk rst a "2" "5" "3" "4" "1"
    let idle := [← t.lookup "6",← t.lookup "8"]
    match rest with
    | [] =>
      guard (t.lookup "10" == some "VCC" && t.lookup "13" == some "VCC" &&
        t.lookup "11" == some "GND" && t.lookup "12" == some "GND")
      return ([x],(← t.lookup "9") :: idle)
    | b :: rs =>
      let y ← indexedChannel wires t clk rst b "12" "9" "11" "10" "13"
      let (cells,spares) ← indexedRegisters wires clk rst chips rs (i+1)
      return (x :: y :: cells, idle ++ spares)

-- Rewrite each bind pointwise to avoid function extensionality.
theorem indexedEq (wires : Pairs) (clk rst : String) (chips : List Chip) :
    ∀ (rs : List Reg) (i : Nat), indexedRegisters wires clk rst chips rs i = registers wires clk rst chips rs i
  | [], _ => rfl
  | a :: rest, i => by
    rw [indexedRegisters,registers]
    apply bindEq rfl
    intro p
    apply bindEq rfl
    intro t
    apply bindEq (indexedChannelEq _ _ _ _ _ _ _ _ _ _)
    intro x
    apply bindEq rfl
    intro u
    apply bindEq rfl
    intro v
    cases rest with
    | nil => rfl
    | cons b rs =>
      apply bindEq (indexedChannelEq _ _ _ _ _ _ _ _ _ _)
      intro y
      apply bindEq (indexedEq wires clk rst chips rs (i+1))
      intro z
      rfl

end Bank

open Diagram HDL SV Lean
namespace DiagramProof
set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

-- Round every cut down to a whole package. The final slice retains any
-- single occupied channel and its three unused pins.
theorem channels : registers frozen.wires frozen.graph.1.1.1 frozen.graph.1.1.2.2.1
    (frozen.sheet.2.2.filter regPart) frozen.graph.1.2.1 1 = some hints.1 := by
  apply Bank.halves (frozen.graph.1.2.1.length / 4)
  · rfl
  all_goals
    apply Bank.halves (frozen.graph.1.2.1.length / 8)
    · rfl
  all_goals
    rw [← Bank.indexedEq]
    artifactEq
end DiagramProof

-- The layout proof asks artifactEq for this same closed equation.
-- Route only the register subgoal through the proved split. Other calls
-- still use Chunks.artifactEq and its original kernel checks.
open Lean Elab Tactic in
elab_rules : tactic
  | `(tactic| artifactEq) => do
    let t ← instantiateMVars (← getMainTarget)
    let_expr Eq _ lhs _ := t | throwUnsupportedSyntax
    unless lhs.isAppOf ``Diagram.registers do throwUnsupportedSyntax
    evalTactic (← `(tactic| exact DiagramProof.channels))
