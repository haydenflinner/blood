// One session of a page that switches forms and posts, pressed 300 times: each press changes the
// page's state through a pact method. node repeated_calls_wasm_test.mjs lina_vm.wasm
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./runner.mjs";

const vm = load(readFileSync(process.argv[2])).exports;
function store(bytes) {
    const ptr = vm.blood_alloc(bytes.length, 16) >>> 0;
    new Uint8Array(vm.memory.buffer, ptr, bytes.length).set(bytes);
    return [ptr, bytes.length];
}
const text = (s) => store(new TextEncoder().encode(s));
const source = text(`enum Form { Words, Photo, Quote }
struct Post { form: Form, title: str, tags: [str] }
struct Draft { form: Form, title: str, tags: [str], undo: [Post] }
pact Button { fn press(self) -> int; }
struct Pick { form: Form }
struct Publish { title: str }
let draft = Draft { form = Form::Words, title = "", tags = [], undo = [] }
let feed: [Post] = []
let turn = 0
impl Button for Pick {
    fn press(self) -> int {
        draft.undo = [Post { form = draft.form, title = draft.title, tags = draft.tags }]
        draft.form = self.form
        draft.tags = match self.form { Words => ["text"], Photo => ["photo", f"n{turn}"], Quote => ["quote", "said", f"n{turn}"] }
        draft.tags.len()
    }
}
impl Button for Publish {
    fn press(self) -> int {
        feed = [Post { form = draft.form, title = self.title, tags = draft.tags }] + feed
        if feed.len() > 5 { feed = feed[0..5] }
        feed.len()
    }
}
fn push<T: Button>(b: T) -> int { b.press() }
fn face(p: Post) -> [str] {
    let head = match p.form { Words => "T", Photo => "P", Quote => "Q" }
    [head, p.title] + p.tags
}
fn show_all() -> str { [face(p).join(",") for p in feed].join(";") + "|" + draft.tags.join(",") + "|" + draft.undo.len().to_str() }
fn step() -> str {
    turn += 1
    let form = [Form::Words, Form::Photo, Form::Quote][turn mod 3]
    let n = push(Pick { form })
    if turn mod 2 == 0 { n += push(Publish { title = f"post {turn}" }) }
    f"{n}#" + show_all()
}
`);
const name = text("step");
const args = store(Uint8Array.of(7, 0, 0, 0, 0));
const out = store(new Uint8Array(4096));

const id = vm.lina_vm_compile(...source, 0, ...out);
assert.notEqual(id, 0n, new TextDecoder().decode(new Uint8Array(vm.memory.buffer, ...out)).split("\0")[0]);
assert.equal(vm.lina_vm_resume(id, 0n, 0, ...out), 0);
let shown = "";
for (let turn = 1; turn <= 300; turn++) {
    const size = vm.lina_vm_call(id, 0n, ...name, ...args, ...out);
    assert.ok(size > 5, `press ${turn} gave ${size}`);
    // A text value: its tag, its length and its bytes.
    shown = new TextDecoder().decode(new Uint8Array(vm.memory.buffer, out[0] + 5, size - 5));
    const own = turn % 3 === 1 ? `photo,n${turn}` : turn % 3 === 2 ? `quote,said,n${turn}` : "text";
    assert.ok(shown.endsWith(`|${own}|1`), `press ${turn}: ${shown}`);
}
assert.equal(shown, "6#T,post 300,text;P,post 298,photo,n298;Q,post 296,quote,said,n296;T,post 294,text;P,post 292,photo,n292|text|1");
vm.lina_vm_free(id);
console.log("repeated calls: ok");
