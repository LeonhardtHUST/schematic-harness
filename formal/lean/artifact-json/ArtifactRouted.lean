import ArtifactSections
import DiagramProof

open HDL Scaled
namespace PinOrder
variable {α : Type}

-- Routing hints choose a leaf. No test assumes the hints are complete
-- or injective; every entry is retained even if two keys coincide.
def route (depth : Nat) : List α → List Nat → Tree α
  | [], _ => empty depth
  | x::xs, k::ks => Scaled.insert x k (route depth xs ks)
  | xs, [] => .leaf xs

def entries : Tree α → List α
  | .leaf xs => xs
  | .fork l r => entries l ++ entries r

theorem vacant (depth : Nat) : entries (empty depth : Tree α) = [] := by
  induction depth with
  | zero => rfl
  | succ _ ih => rw [empty,entries,ih]; rfl

variable [DecidableEq α]

theorem app (x : α) (xs ys : List α) :
    has x (xs ++ ys) = (has x xs || has x ys) := by
  induction xs with
  | nil => rfl
  | cons a xs ih =>
    rw [List.cons_append,has,has,ih]
    by_cases e : x = a
    · rw [if_pos e,if_pos e]; rfl
    · rw [if_neg e,if_neg e]

theorem write (x a : α) (k : Nat) (t : Tree α) :
    has x (entries (Scaled.insert a k t)) = if x = a then true else has x (entries t) := by
  induction t generalizing k with
  | leaf xs => rfl
  | fork l r hl hr =>
    rw [Scaled.insert]
    by_cases e : k % 2 = 0
    · rw [if_pos e,entries,entries,app,app,hl]
      by_cases same : x = a
      · rw [if_pos same,if_pos same]; rfl
      · rw [if_neg same,if_neg same]
    · rw [if_neg e,entries,entries,app,app,hr]
      by_cases same : x = a
      · rw [if_pos same,if_pos same]
        cases has x (entries l) <;> rfl
      · rw [if_neg same,if_neg same]

theorem preserved (x : α) (depth : Nat) (xs : List α) (keys : List Nat) :
    has x (entries (route depth xs keys)) = has x xs := by
  induction xs generalizing keys with
  | nil => rw [route,vacant]
  | cons a xs ih =>
    cases keys with
    | nil => rfl
    | cons k ks => rw [route,write,has,ih]

theorem checked (depth : Nat) (keys : List Nat) {xs ys : List α}
    (h : entries (route depth xs keys) = ys) : equalSet xs ys = true := by
  cases h
  unfold equalSet
  rw [mkSubset _ _ (fun x m => found x _ ((preserved x _ _ _).trans (listed x _ m))),
    mkSubset _ _ (fun x m => found x _ ((preserved x _ _ _).symm.trans (listed x _ m)))]
  rfl
end PinOrder

namespace Wide
open Lean HDL Artifact

set_option maxRecDepth 65536
set_option maxHeartbeats 40000000

noncomputable def board := DiagramProof.frozen.sheet
noncomputable def ports := board.2.1
noncomputable def chips := board.2.2

abbrev Wire := String × String × Names
def readWires (s : String) : Except String (List Wire) := do
  let obs ← (← Json.parse s).getObjVal? "observations"
  let ws ← (← obs.getObjVal? "wires").getArr?
  ws.toList.mapM fun w => do
    let [name] := (← (← w.getObjVal? "net_labels").getArr?).toList | throw "labels"
    let pins ← (← (← w.getObjVal? "pins").getArr?).toList.mapM Json.getStr?
    return (← HDL.text w "id",← name.getStr?,pins)

elab "wireData" : term => do
  let .ok ws := readWires (← IO.FS.readFile "diagram.json") | throwError "wire hints"
  return toExpr ws

noncomputable def ws : List Wire := wireData
noncomputable def drawn := ws.bind fun (_,n,ps) => ps.map (·,n)
noncomputable def netFields := (fields.lookup "nets" >>= Artifact.fields).getD []
noncomputable def nets := netFields.map Prod.fst
-- Hints propose both the component order and each pin's destination.
-- The kernel compares the whole routed list, including net labels, and
-- independently checks the proposed rows against chipPins in consistent.
def readPins (s : String) : Except String (List Pins.Pairs) := do
  let ps ← (← (← Json.parse s).getObjVal? "components").getArr?
  ps.toList.mapM fun c => do
    let p ← Diagram.chip c
    let some ts := Pins.pairs p.2.1 | throw "terminals"
    let some supply := Pins.pairs p.2.2.1 | throw "power"
    return (ts ++ supply).map fun (k,n) => (Diagram.chipName p ++ "." ++ k,n)

-- Scaled.insert consumes the low bit first. Reverse the position bits
-- so left-to-right traversal yields the original component order.
def address (depth n : Nat) : Nat := Id.run do
  let mut x := n
  let mut out := 0
  for _ in [:depth] do
    out := out * 2 + x % 2
    x := x / 2
  return out

elab "pinData" : term => do
  let raw ← IO.FS.readFile "diagram.json"
  let .ok ws := readWires raw | throwError "wire hints"
  let .ok ps := readPins raw | throwError "pin hints"
  let depth := Nat.log2 ps.join.length + 1
  let mut index : Lean.RBMap String Nat compare := {}
  let mut i := 0
  for (k,_) in ps.join do
    index := index.insert k (address depth i)
    i := i+1
  let names := ws.bind fun w => w.2.2
  return toExpr (ps,depth,names.map fun k => index.findD k 0)

noncomputable def hints : List Pins.Pairs × Nat × List Nat := pinData
noncomputable def pinMap := hints.1
noncomputable def expected := pinMap.join.map Prod.snd ++ ports.map (·.2.2)

theorem add {a b : Bool} (h : a = true) (j : b = true) : (a && b) = true := by
  rw [h,j]; rfl

-- Keep the uniqueness check below the kernel's conversion-cache limit.
-- Besides the two halves, check every name in the prefix against all
-- names in the suffix, including those in the same index bucket.
def disjoint (xs ys : Names) := all
  (fun x => !Scaled.present x (Scaled.code x) (Scaled.index Scaled.code ys).1) xs

private theorem disjointEq (xs ys : Names) :
    disjoint xs ys = all (fun x => !has x ys) xs := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    unfold disjoint at *
    rw [all,all,Scaled.indexed _ _ _,ih]

private theorem neither (a b : Bool) (h : (!a) = true) (k : (!b) = true) :
    (!(a || b)) = true := by
  cases a <;> cases b <;> first | rfl | contradiction

private theorem together (xs ys : Names) (a : distinct xs = true) (b : distinct ys = true)
    (c : all (fun x => !has x ys) xs = true) : distinct (xs ++ ys) = true := by
  induction xs with
  | nil => exact b
  | cons x xs ih =>
    rw [List.cons_append,distinct,PinOrder.app]
    exact add (neither _ _ (both a).1 (both c).1) (ih (both a).2 (both c).2)

private theorem splitUnique (n : Nat) (xs : Names)
    (a : (Scaled.index Scaled.code (xs.take n)).2 = true)
    (b : (Scaled.index Scaled.code (xs.drop n)).2 = true)
    (c : disjoint (xs.take n) (xs.drop n) = true) :
    (Scaled.index Scaled.code xs).2 = true := by
  rw [Scaled.dedup] at a b ⊢
  rw [disjointEq] at c
  have h := together _ _ a b c
  rw [List.take_append_drop] at h
  exact h

theorem distinctPins : (Scaled.index Scaled.code (drawn.map Prod.fst)).2 = true := by
  apply splitUnique (drawn.length / 2)
  · artifactEq
  · artifactEq
  artifactEq

theorem declared : Scaled.fastSet Scaled.code nets expected = true := by
  apply add
  · artifactEq
  artifactEq

theorem alignment : equalSet drawn pinMap.join = true := by
  apply PinOrder.checked hints.2.1 hints.2.2
  temporalEq

theorem wireEq : sameWiring nets expected drawn pinMap.join = true := by
  unfold sameWiring
  rw [Scaled.sets (fun x : String × String => Scaled.code x.1)]
  exact add (add distinctPins declared) alignment

theorem relation : (distinct (chips.map Diagram.chipName) && distinct (ws.map Prod.fst) &&
    distinct (ws.map (·.2.1)) && sameWiring nets expected drawn pinMap.join) = true := by
  apply add _ wireEq
  rw [← Scaled.dedup,← Scaled.dedup,← Scaled.dedup]
  temporalEq

theorem via {α β : Type} {x : Option α} {k : α → Option β} {t : Option β}
    (w : α) (h : x = some w) (next : k w = t) : (x >>= k) = t := by
  rw [h]; exact next

noncomputable def obs := (fields.lookup "observations" >>= Artifact.fields).getD []
noncomputable def wireList := (obs.lookup "wires" >>= Artifact.list).getD []
noncomputable def chipList := (fields.lookup "components" >>= Artifact.list).getD []

theorem ok {x : Bool} (h : x = true) : (guard (x = true) : Option Unit) = some () := by
  rw [h]; rfl

theorem consistent : connected fields ports chips = some () := by
  unfold connected
  apply via (.obj obs)
  · temporalEq
  apply via obs
  · temporalEq
  apply via (.arr [])
  · temporalEq
  apply via (.arr wireList)
  · temporalEq
  apply via wireList
  · temporalEq
  apply via ws
  · apply Chunks.block 224
    · artifactEq
    artifactEq
  apply via (.obj netFields)
  · temporalEq
  apply via netFields
  · temporalEq
  apply via nets
  · artifactEq
  apply via pinMap
  · apply Chunks.block 48
    · artifactEq
    artifactEq
  exact ok relation

theorem selected : sheet doc.2.2 = some board := by
  unfold sheet
  apply via fields
  · temporalEq
  apply via ()
  · temporalEq
  apply via ports
  · artifactEq
  apply via (.arr chipList)
  · temporalEq
  apply via chipList
  · temporalEq
  apply via chips
  · apply Chunks.block 48
    · artifactEq
    artifactEq
  apply via () consistent
  temporalEq

end Wide
