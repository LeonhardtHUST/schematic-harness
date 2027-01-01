import ReadNested
import ConeLookup

namespace NestedFast
open HDL SV Composition Nested

-- ConeLookup preserves the first matching value, even for collisions.
-- The SV parser compares keys in the opposite argument order.
private theorem lookup (xs : Bindings) (n : String) :
    xs.lookup n = findName xs n := by
  induction xs with
  | nil => rfl
  | cons p xs ih =>
    obtain ⟨k,v⟩ := p
    unfold findName at *
    rw [List.lookup, List.find?]
    dsimp only
    cases a : n == k with
    | true =>
      have h := eq_of_beq a
      subst k
      rw [a]
      rfl
    | false =>
      cases b : k == n with
      | false => exact ih
      | true =>
        have h := (eq_of_beq b).symm
        subst k
        rw [b] at a
        contradiction

def rename (i : Part) (x : String) :=
  (ConeLookup.get i.signals x).getD (localName i.name x)

theorem renameEq (i : Part) (x : String) : rename i x = Composition.resolve i x := by
  rw [rename, ConeLookup.getEq, lookup]
  rfl

private theorem mapEq {α β : Type} {f g : α → β} (h : ∀ x, f x = g x) (xs : List α) :
    xs.map f = xs.map g := by
  induction xs with
  | nil => rfl
  | cons x xs ih => rw [List.map_cons, List.map_cons, h, ih]

private theorem allEq {α : Type} {f g : α → Bool} (h : ∀ x, f x = g x) (xs : List α) :
    all f xs = all g xs := by
  induction xs with
  | nil => rfl
  | cons x xs ih => rw [all,all,h,ih]

def nextReg (i : Part) (r : Reg) : Reg := (rename i r.1,rename i r.2.1,r.2.2)
theorem regEq (i : Part) (r : Reg) : nextReg i r = reg i r := by
  rw [nextReg,renameEq,renameEq]
  rfl

private theorem termEq (i : Part) (t : Term) :
    relabel (rename i) t = relabel (Composition.resolve i) t := by
  induction t with
  | bit _ => rfl
  | ref _ => rw [relabel, relabel, renameEq]
  | inv _ ih => rw [relabel, relabel, ih]
  | bin _ _ _ a b => rw [relabel, relabel, a, b]
  | mux _ _ _ a b c => rw [relabel, relabel, a, b, c]

def lift (i : Part) (n : Net) : Net := (rename i n.1, relabel (rename i) n.2)
theorem liftEq (i : Part) (n : Net) : lift i n = liftNet i n := by
  rw [lift, renameEq, termEq]
  rfl

def registers : List Part → List Reg
  | [] => []
  | i :: is => i.body.1.2.1.map (nextReg i) ++ registers is

theorem regsEq (is : List Part) : registers is = Composition.registers is := by
  induction is with
  | nil => rfl
  | cons i is ih =>
    rw [registers,Composition.registers,mapEq (regEq i),ih]

def drivers : List Part → Program
  | [] => []
  | i :: is => (equations i.body.2).map (lift i) ++ drivers is

theorem driversEq (is : List Part) : drivers is = driversOf is := by
  induction is with
  | nil => rfl
  | cons i is ih =>
    rw [drivers,driversOf,mapEq (liftEq i),ih]

def wires (is : List Part) := is.bind fun i => i.body.2.2.2.1.map (rename i)
theorem wiresEq (is : List Part) :
    wires is = is.bind fun i => i.body.2.2.2.1.map (Composition.resolve i) := by
  unfold wires List.bind
  apply congrArg List.join
  apply mapEq
  intro i
  exact mapEq (renameEq i) _

-- Reuse the binding index when lifting state and combinational equations
-- through several levels. The original tree and all instance paths remain.
def netlist : Forest → Program
  | .nil => []
  | .leaf i r => (equations i.body.2).map (lift i) ++ netlist r
  | .branch i t r => (netlist t).map (lift i) ++ netlist r

theorem netlistEq (t : Forest) : netlist t = flatten t := by
  induction t with
  | nil => rfl
  | leaf i r ih => rw [netlist,flatten,mapEq (liftEq i),ih]
  | branch i t r inside ih => rw [netlist,flatten,mapEq (liftEq i),inside,ih]

private def bindBank (i : Part) (b : Bank) : Bank :=
  { liftBank i b with regs := b.regs.map (nextReg i) }

private theorem bindBankEq (i : Part) (b : Bank) : bindBank i b = liftBank i b := by
  rw [bindBank,mapEq (regEq i)]
  obtain ⟨_,⟨_,_,_,_,_⟩,_⟩ := b
  rfl

def scopes : Forest → List Bank
  | .nil => []
  | .leaf i r => ⟨i.name,controlOf i,i.body.1.2.1.map (nextReg i)⟩ :: scopes r
  | .branch i t r => (scopes t).map (bindBank i) ++ scopes r

theorem scopesEq (t : Forest) : scopes t = banks t := by
  induction t with
  | nil => rfl
  | leaf i r ih => rw [scopes,banks,mapEq (regEq i),ih]
  | branch i t r inside ih => rw [scopes,banks,mapEq (bindBankEq i),inside,ih]

-- The hierarchy parser rejects data ports that alias clock or reset.
def data (ctl : Control) (i : Part) :=
  (inputs i.body.2 ++ outputs i.body.2).all fun x =>
    rename i x != ctl.1 && rename i x != ctl.2.2.1

theorem dataEq (ctl : Control) (is : List Part) :
    is.all (data ctl) = is.all (dataOnly ctl) := by
  have item (i : Part) : data ctl i = dataOnly ctl i := by
    unfold data dataOnly
    induction (inputs i.body.2 ++ outputs i.body.2) with
    | nil => rfl
    | cons x xs ih => rw [List.all,List.all,renameEq,ih]
  induction is with
  | nil => rfl
  | cons i is ih => rw [List.all,List.all,item,ih]

-- Compare sets of state labels across different scopes.
def separate {α : Type} (id : α → String) (ns : α → Names) (xs : List α) :=
  all (fun a => all (fun b => id a == id b ||
    all (fun x => !Scaled.present x (Scaled.code x) (Scaled.index Scaled.code (ns b)).1) (ns a)) xs) xs

theorem sepEq {α : Type} (id : α → String) (ns : α → Names) (xs : List α) :
    separate id ns xs =
      all (fun a => all (fun b => id a == id b || all (fun x => !has x (ns b)) (ns a)) xs) xs := by
  unfold separate
  apply allEq; intro a
  apply allEq; intro b
  apply congrArg (fun v => id a == id b || v)
  apply allEq; intro x
  rw [Scaled.indexed Scaled.code (ns b) x]

def labels (i : Part) := i.body.1.2.1.map fun r => rename i r.1

theorem partsEq (d : Design) :
    separate Part.name labels d.parts = Composition.separated d := by
  have same (i : Part) : labels i = privateQ i := mapEq (fun _ => renameEq i _) _
  rw [sepEq]
  unfold Composition.separated
  apply allEq; intro i
  apply allEq; intro j
  rw [same i, same j]

-- Use indexed name resolution only for the instance-specific bindings.
def machine (d : Design) : Machine :=
  let rs := registers d.parts
  let ps := (d.ports.filter fun p => p.1 != d.ctl.1 && p.1 != d.ctl.2.2.1).bind fun p =>
    (flat p).map (fun x => (x,p.2.1.getD false))
  let cuts := rs.bind fun r => [(r.1,false),(r.2.1,true)]
  ((d.ctl,rs,shape d), d.top,ps ++ cuts,d.wires.bind flat ++ wires d.parts,drivers d.parts)

theorem expandEq (d : Design) : expand d = machine d := by
  rw [machine,wiresEq,regsEq,driversEq]
  rfl

end NestedFast
