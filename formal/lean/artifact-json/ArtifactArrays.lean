import ArtifactScan
namespace Wide
open Artifact Temporal HDL Lean
set_option maxHeartbeats 40000000
set_option maxRecDepth 65536

-- A slice ends immediately after a comma. The second slice still runs
-- the original grammar and has to consume the rest of the same array.
def prefixItems (g : Grammar Value) : Nat → Stream → Option (List Value × Stream)
  | 0, ts => some ([],ts)
  | n+1, ts => do
    let (x,tail) ← g.run ts
    let (true,rest) ← (optionalToken ",").run tail | none
    let (xs,r) ← prefixItems g n rest
    return (x::xs,r)

theorem prefixOk {g : Grammar Value} {n k : Nat} {ts mid r : Stream} {xs ys : List Value}
    (a : prefixItems g n ts = some (xs,mid))
    (b : (items g k).run mid = some (ys,r)) :
    (items g (k+n)).run ts = some (xs ++ ys,r) := by
  induction n generalizing ts xs with
  | zero =>
    cases a
    exact b
  | succ n ih =>
    rw [prefixItems] at a
    cases h : g.run ts with
    | none => rw [h] at a; cases a
    | some p =>
      obtain ⟨x,tail⟩ := p
      rw [h] at a
      dsimp only [bind,Option.bind] at a
      cases c : (optionalToken ",").run tail with
      | none => rw [c] at a; cases a
      | some q =>
        obtain ⟨flag,rest⟩ := q
        cases flag with
        | false => rw [c] at a; cases a
        | true =>
          cases d : prefixItems g n rest with
          | none => rw [c] at a; dsimp only at a; rw [d] at a; cases a
          | some t =>
            obtain ⟨zs,l⟩ := t
            rw [c] at a; dsimp only at a; rw [d] at a
            have e : x::zs = xs ∧ l = mid := Prod.mk.inj (Option.some.inj a)
            rcases e with ⟨rfl,rfl⟩
            rw [Nat.add_succ,items]
            apply runBind h
            apply runBind c
            apply runBind (ih d)
            rfl

theorem arrRun {depth : Nat} {ts r : Stream} {xs : List Value}
    (a : (items (value depth) fuel).run ts = some (xs,"]"::r))
    (b : (optionalToken "]").run ts = some (false,ts)) :
    (value (depth+1)).run ("["::ts) = some (.arr xs,r) := by
  rw [value,seq,show (optionalToken "{").run ("["::ts) = some (false,"["::ts) from rfl]
  dsimp only [Option.bind]
  rw [if_neg (by decide : false ≠ true),seq,show look.run ("["::ts) = some ("[","["::ts) from rfl]
  dsimp only [Option.bind]
  rw [if_pos (show ("[" == "[") = true from rfl)]
  apply runBind
    (p:=array (value depth))
    (x:=xs) (r:=r)
  · unfold array
    apply runBind (show (want "[").run ("["::ts) = some ((),ts) from rfl)
    apply runBind b
    apply runBind a
    rfl
  · rfl

theorem memberArray {depth : Nat} {ts r : Stream} {key : String} {xs : List Value}
    (a : (items (value depth) fuel).run ts = some (xs,"]"::r))
    (b : (optionalToken "]").run ts = some (false,ts))
    (d : stringVal.run (("\"" ++ key)::":"::"["::ts) = some (key,":"::"["::ts)) :
    (member (value (depth+1))).run (("\"" ++ key)::":"::"["::ts) = some ((key,.arr xs),r) := by
  unfold member
  apply runBind d
  apply runBind (show (want ":").run (":"::"["::ts) = some ((),"["::ts) from rfl)
  apply runBind (arrRun a b)
  rfl
theorem halves (n : Nat) (mid : HDL.Stream) {g : Grammar Value} {ts r : HDL.Stream} {xs : List Value}
    (h : (fuel - n) + n = fuel)
    (a : prefixItems g n ts = some (xs.take n,mid))
    (b : (items g (fuel-n)).run mid = some (xs.drop n,r)) :
    (items g fuel).run ts = some (xs,r) := by
  have eq := prefixOk a b
  rw [h, List.take_append_drop] at eq
  exact eq

def elems (x : Value) : List Value := (Artifact.list x).getD []

-- Compute candidate offsets only. The kernel checks both sides of each
-- boundary against the exact tokens and values in the original sections.
elab "readCuts" : term => do
  let raw := partition (← IO.FS.readFile "diagram.json").data
  let some toks := Artifact.tokens raw | throwError "invalid input"
  let "{"::ts := toks | throwError "invalid object"
  let mut rest := ts
  let mut c := (0,0)
  let mut w := (0,0)
  for _ in [:10] do
    let some ((key,x),r) := (member (value 9)).run rest | throwError "missing member"
    if key == "components" then
      let n := (elems x).length / 2
      if let some (_,t) := prefixItems (value 8) n (rest.drop 3) then c := (n,rest.length - t.length)
    if key == "observations" then
      let some ((_,v)::_) := Artifact.fields x | throwError "missing wires"
      let n := (elems v).length / 2
      if let some (_,t) := prefixItems (value 7) n (rest.drop 6) then w := (n,rest.length - t.length)
    rest := r.drop 1
  return toExpr (c,w)
def cuts : (Nat × Nat) × (Nat × Nat) := readCuts
noncomputable def components := elems (atKey 5).2

-- The workbench serializes components and observations in this order.
-- Keep direct grammar reduction available for other field orders.
theorem part5 : (member (value 9)).run (suffix 5) = some (atKey 5,"," :: suffix 6) := by
  first
  | apply memberArray (key:="components") (ts:=(suffix 5).drop 3) (xs:=components)
    · apply halves cuts.1.1 ((suffix 5).drop cuts.1.2)
      · rfl
      · artifactEq
      · artifactEq
    · artifactEq
    · artifactEq
  | temporalEq

theorem firstField {k : Nat} {ts rest r : Stream} {x : String × Value} {xs : Fields}
    (a : (member (value 8)).run ts = some (x,","::rest))
    (b : (items (member (value 8)) k).run rest = some (xs,r)) :
    (items (member (value 8)) (k+1)).run ts = some (x::xs,r) := by
  rw [items]
  apply runBind a
  apply runBind (show (optionalToken ",").run (","::rest) = some (true,rest) from rfl)
  apply runBind b
  rfl

noncomputable def observations := (Artifact.fields (atKey 7).2).getD []
noncomputable def wires := elems ((observations.head?).getD ("",.yes)).2
noncomputable def tail := "\"crossings"::":"::"["::"]"::"}"::","::suffix 8
theorem part7 : (member (value 9)).run (suffix 7) = some (atKey 7,"," :: suffix 8) := by
  first
  | apply memberObj (ts:=(suffix 7).drop 3) (key:="observations") (xs:=observations)
    · apply firstField (rest:=tail) (k:=fuel-1) (x:=("wires",.arr wires)) (xs:=observations.drop 1)
      · apply memberArray (key:="wires") (ts:=(suffix 7).drop 6) (xs:=wires)
        · apply halves cuts.2.1 ((suffix 7).drop cuts.2.2)
          · rfl
          · artifactEq
          · artifactEq
        · artifactEq
        · artifactEq
      · artifactEq
    · artifactEq
    · artifactEq
    · artifactEq
  | temporalEq

-- The exported nets object has many keys. Check their uniqueness with
-- Scaled.dedup and retain the direct grammar check for reordered objects.
noncomputable def netBody := (suffix 6).drop 3
noncomputable def netKeys := (Artifact.fields (atKey 6).2).getD []
theorem part6 : (member (value 9)).run (suffix 6) = some (atKey 6,"," :: suffix 7) := by
  first
  | apply memberObj (ts:=netBody) (key:="nets") (xs:=netKeys)
    · artifactEq
    · artifactEq
    · rw [← Scaled.dedup]
      artifactEq
    · artifactEq
  | temporalEq

theorem complete : finish grammar doc.2.1 = some doc.2.2 := by
  apply obj (depth := 9)
  · change (items (member (value 9)) fuel).run (suffix 0) =
      some ([atKey 0,atKey 1,atKey 2,atKey 3,atKey 4,atKey 5,atKey 6,atKey 7,atKey 8,atKey 9],["}"])
    apply cons (suffix 1)
    · artifactEq
    apply cons (suffix 2)
    · artifactEq
    apply cons (suffix 3)
    · artifactEq
    apply cons (suffix 4)
    · artifactEq
    apply cons (suffix 5)
    · artifactEq
    apply cons (suffix 6) part5
    apply cons (suffix 7) part6
    apply cons (suffix 8) part7
    apply cons (suffix 9)
    · artifactEq
    apply last
    artifactEq
  · temporalEq
  · temporalEq
end Wide
