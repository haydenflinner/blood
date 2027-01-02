// Programs whose top-level values are read before their line, or changed by code that no call
// names, as single strings: node late_values_wasm_test.mjs lina_vm.wasm
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./runner.mjs";

const evaluate = load(readFileSync(process.argv[2]));
const good = {
    "an item that `map` runs reads a later constant": `fn last() -> str { steps[0] }
const COMMA = ", ";
fn show(s: str) -> str { s + COMMA }
let steps = ["x"].map(show)
check last() == "x, "`,
    "an `impl Show` names a later value": `let a = f"{4}"
let b = a + "!"
struct B { n: int }
impl Show for B { fn show(self) -> str { b } }
check b == "4!"`,
    "two names of one `const` line": `const L = f"{1}"
const X = "x"
const P_(A, B) = (X, "b")
struct W { n: int }
impl Show for W { fn show(self) -> str { P_A } }
check P_A == "x"`,
    "a call before the line of two names": `fn first() -> str { P_A }
let s = first()
const X = "x"
const P_(A, B) = (X, "b")
check s == "x"`,
    "a write through a pact method": `fn junk(n: int) -> int { let xs = for i in 0..n collect [i, i]; xs.len() }
let log: [[int]] = [[0]]
pact Act { fn act(self, x: int) -> int; }
struct A { n: int }
impl Act for A { fn act(self, x: int) -> int { log = log + [[x, self.n]]; x } }
fn gen<T: Act>(t: T, x: int) -> int { t.act(x) }
let r = gen(A { n = 1 }, 4)
let _ = junk(20)
check r == 4 && log == [[0], [4, 1]]`,
    "a write through the default body of a pact method": `fn junk(n: int) -> int { let xs = for i in 0..n collect [i, i]; xs.len() }
let log: [[int]] = [[0]]
pact Act { fn n(self) -> int; fn act(self, x: int) -> int { log = log + [[x, self.n()]]; x } }
struct A { k: int }
impl Act for A { fn n(self) -> int { self.k } }
fn go(a: A) -> int { a.act(4) }
let r = go(A { k = 1 })
let _ = junk(20)
check r == 4 && log == [[0], [4, 1]]`,
    "a write through an operator": `fn junk(n: int) -> int { let xs = for i in 0..n collect [i, i]; xs.len() }
let log: [[int]] = [[0]]
struct V { n: int }
impl V { fn add(self, o: V) -> V { log = log + [[self.n, o.n]]; V { n = self.n + o.n } } }
fn plus(a: V, b: V) -> int { let c = a + b; c.n }
let r = plus(V { n = 1 }, V { n = 2 })
let _ = junk(20)
check r == 3 && log == [[0], [1, 2]]`,
    "a write through an `impl Show`": `fn junk(n: int) -> int { let xs = for i in 0..n collect [i, i]; xs.len() }
let log: [[int]] = [[0]]
struct V { n: int }
impl Show for V { fn show(self) -> str { log = log + [[self.n, 7]]; "v" } }
fn say(a: V) -> int { let s = f"{a}"; s.len() }
let r = say(V { n = 1 })
let _ = junk(20)
check r == 1 && log == [[0], [1, 7]]`,
    "a write through a subscript": `fn junk(n: int) -> int { let xs = for i in 0..n collect [i, i]; xs.len() }
let log: [[int]] = [[0]]
struct G { n: int }
impl G {
    subscript(i: int) -> int { get { self.n + i } set { log = log + [[i, new_value]]; self.n = new_value; } }
}
fn poke(x: int) -> int { let g = G { n = 1 }; g[x] = 9; g.n }
let r = poke(1)
let _ = junk(20)
check r == 9 && log == [[0], [1, 9]]`,
};
for (const [name, source] of Object.entries(good)) {
    const result = evaluate.report(source);
    assert.equal(result.ok, true, `${name}: ${JSON.stringify(result)}`);
    assert.equal(result.checks_passed, 1, name);
}

const stops = [
    ["`later` is read before its line has run", `let count = 4
let first = total()
fn total() -> int { count + later }
let later = 1
later += 1
check first == 5`],
    ["`A` is read while its value is being worked out", `const A = f()
fn f() -> int { A + 1 }
check A == 1`],
    ["`later` is read before its line has run", `let first = total()
fn total() -> int { later.len() }
let later = [1]
later.add(2)
check first == 1`],
    // The value of each `b` rests on a value that code no call names changes before its line.
    ["`b` is read before its line has run", `pact Bump { fn bump(inout self); fn twice(inout self) { self.bump(); self.bump(); } }
struct C { n: int }
impl Bump for C { fn bump(inout self) { self.n = self.n + 1; } }
let c = C { n = 0 }
fn early() -> int { b }
early()
c.twice()
let b = c.n`],
    ["`b` is read before its line has run", `let log: [str] = []
struct V { n: int }
impl Add for V { type Out = V; fn add(self, o: V) -> V { log.push("add"); V { n = self.n + o.n } } }
fn early() -> int { b.n }
early()
let b = V { n = 1 } + V { n = 2 }`],
    ["`b` is read before its line has run", `let n = 0
struct V { k: int }
impl Show for V { fn show(self) -> str { n = n + 1; f"V{n}" } }
fn early() -> str { b }
early()
let b = f"{V { k = 2 }}"`],
    ["`b` is read before its line has run", `let n = 0
struct V { k: int }
impl Eq for V { fn eq(self, o: V) -> bool { n = n + 1; self.k == o.k } }
fn early() -> bool { b }
early()
let b = V { k = 2 } == V { k = 2 }`],
];
for (const [why, source] of stops) {
    const result = evaluate.report(source);
    assert.equal(result.ok, false);
    assert.ok(JSON.stringify(result).includes(why), JSON.stringify(result));
}
// The same instance still works after the stops.
assert.equal(evaluate.report("check 1 == 1").ok, true);
console.log("late values: ok");
