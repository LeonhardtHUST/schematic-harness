import Lexer

/- The hierarchy grammar sits above the scalar/vector expression grammar.
   A leaf is a token stream, retaining parentheses, subscripts and operators.
   The checks here specialize the hierarchy of *accepted* programs. They do
   not attempt the JS front end's scope, width or electrical diagnostics. -/
namespace Hierarchy
abbrev Text := List String
abbrev Named (α : Type) := List (String × α)
abbrev Env := Named Nat
abbrev Names := Named String
abbrev Bindings := Named Text
abbrev Library := Named Text

-- Split only at the matching delimiter. Balanced begin/end is required
-- even in an inactive arm. The returned suffix excludes the delimiter.
def cut (left right : String) : Nat → Text → Option (Text × Text)
  | _, [] => none
  | n, x :: xs =>
    if x == right && n == 0 then some ([], xs)
    else
      let depth := if x == left then n+1 else if x == right then n-1 else n
      (cut left right depth xs).map fun (pre,post) => (x :: pre, post)

def before (sep : String) := cut "" sep 0

def commas : Text → List Text
  | [] => [[]]
  | x :: xs =>
    let tail := commas xs
    if x == "," then [] :: tail else (x :: tail.headD []) :: tail.drop 1

def modules : Nat → Text → Option Library
  | _, [] => some []
  | n+1, "module" :: name :: xs => do
    let (piece,tail) ← before "endmodule" xs
    let rest ← modules n tail
    guard ((rest.lookup name).isNone)
    return (name,piece) :: rest
  | _, _ => none

-- Use the declared parameter names, never the order of overrides.
def param (tokens : Text) : Option (String × Text) := do
  let rest := match tokens with
    | "parameter" :: "integer" :: xs | "parameter" :: xs => xs
    | xs => xs
  let id :: "=" :: expr := rest | none
  return (id,expr)

def named (tokens : Text) : Option (String × Text) := do
  let "." :: id :: "(" :: expr := tokens | none
  guard (expr.getLast? == some ")")
  return (id,expr.dropLast)

def options (decl : Bool) : Text → Option (Bindings × Text)
  | "#" :: "(" :: xs => do
    let (pairs,rest) ← cut "(" ")" 0 xs
    let fields ← (commas pairs).mapM (if decl then param else named)
    return (fields,rest)
  | xs => some ([],xs)

structure Port where
  dir : String
  size : Text
  name : String

def dimension : Text → Option (Text × Text)
  | "[" :: xs => do
    let (w,rest) ← before "]" xs
    return ("[" :: w ++ ["]"],rest)
  | xs => some ([],xs)

def port (dir : String) (size : Text) (tokens : Text) : Option Port := do
  let [name] := tokens | none
  return ⟨dir,size,name⟩

def ports (dir : String) (size : Text) : List Text → Option (List Port)
  | [] => some []
  | (x :: xs) :: rest => do
    if x == "input" || x == "output" then
      let items := match xs with | "wire" :: tail => tail | _ => xs
      let (shape,ids) ← dimension items
      return (← port x shape ids) :: (← ports x shape rest)
    else
      guard (dir != "")
      return (← port dir size [x]) :: (← ports dir size rest)
  | [] :: _ => none

def header (source : Text) : Option (Bindings × List Port × Text) := do
  let (defaults, "(" :: xs) ← options true source | none
  let (pins,";" :: body) ← before ")" xs | none
  return (defaults,← ports "" [] (commas pins),body)

structure Loop where
  variableName : String
  first : Text
  op : String
  limit : Text
  body : Text

inductive Item where
  | statement (tokens : Text)
  | branch (condition yes no : Text)
  | generate (spec : Loop)
  | child (name : String) (params pins : Bindings)

def block : Text → Option (Text × Text)
  | "begin" :: ":" :: _label :: xs => cut "begin" "end" 0 xs
  | _ => none

def forBody (spec body : Text) : Option Item := do
  let data := match spec with | "genvar" :: rest => rest | _ => spec
  let varName :: "=" :: rest := data | none
  let (start,counter :: op :: after) ← before ";" rest | none
  let (stop,[target,"=",arg,step,"1"]) ← before ";" after | none
  guard (counter == varName && target == varName && arg == varName)
  guard (((op == "<" || op == "<=") && step == "+") ||
    ((op == ">" || op == ">=") && step == "-"))
  return .generate ⟨varName,start,op,stop,body⟩

def simple (op : String) (tokens : Text) : Option Item := do
  if op == "assign" then return .statement (op :: tokens ++ [";"])
  if ["and","or","nand","nor","xor","not"].contains op then
    -- Named and anonymous primitives both flatten to anonymous gates.
    let args := if tokens.head? == some "(" then tokens else tokens.drop 1
    return .statement (op :: args ++ [";"])
  let (params,_ :: "(" :: args) ← options false tokens | none
  guard (args.getLast? == some ")")
  return .child op params (← (commas args.dropLast).mapM named)

-- Wire declarations are hoisted only within their immediate lexical scope.
def items : Nat → Text → Option (List Port × List Item)
  | _, [] => some ([],[])
  | n+1, x :: xs => do
    if x == "generate" || x == "endgenerate" then return ← items n xs
    if x == "genvar" then
      let (_,rest) ← before ";" xs
      return ← items n rest
    if x == "wire" then
      let (shape,decl) ← dimension xs
      let (vars,rest) ← before ";" decl
      let (wires,actions) ← items n rest
      return ((← (commas vars).mapM (port "wire" shape)) ++ wires,actions)
    let (action,tail) ← if x == "for" || x == "if" then do
        let "(" :: args := xs | none
        let (condTokens,after) ← before ")" args
        let (body,rest) ← block after
        if x == "for" then pure (← forBody condTokens body,rest)
        else match rest with
          | "else" :: more => do
            let (no,tail) ← block more
            pure (.branch condTokens body no,tail)
          | _ => pure (.branch condTokens body [],rest)
      else do
        let (statement,rest) ← before ";" xs
        pure (← simple x statement,rest)
    let (wires,actions) ← items n tail
    return (wires,action :: actions)
  | _, _ => none

end Hierarchy
