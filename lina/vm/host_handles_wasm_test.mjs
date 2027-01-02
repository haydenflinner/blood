// Equality of host handles in the Wasm VM. Each `open(n)` gives a new handle, and only the host
// knows that two of them stand for the same `n`, so the VM asks it: module 0, function 1.
//
//   node lina/vm/host_handles_wasm_test.mjs LINA_VM_WASM
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./runner.mjs";

const bytes = readFileSync(process.argv[2]);
const head = `
@opaque @host_handle(1)
struct Frame {}
struct Box { f: Frame, n: int }
enum Slot { Full(Frame), Empty }
fn open(n: int) -> Frame @host(900, 1);
`;

/// Runs `source` against a host whose `compare(a, b)` answers the equality question.
function run(source, compare) {
    const opened = [];
    const asked = [];
    const { exports: vm } = load(bytes, undefined, 1 << 20, (_ctx, module, fn, req, _bulk, response, done) => {
        const data = new DataView(req.buffer, req.byteOffset, req.byteLength);
        const reply = new DataView(response.buffer, response.byteOffset, response.byteLength);
        if (module === 900) {
            opened.push(Number(data.getBigInt64(5, true)));
            reply.setUint8(0, 6);
            reply.setUint16(1, 1, true);
            reply.setUint32(3, opened.length - 1, true);
            done(7);
            return 0;
        }
        // Two arguments, each a handle: tag 6, its kind and its number.
        assert.deepEqual([module, fn, req.length, data.getUint32(0, true)], [0, 1, 18, 2]);
        assert.deepEqual([data.getUint8(4), data.getUint16(5, true), data.getUint8(11), data.getUint16(12, true)], [6, 1, 6, 1]);
        const pair = [opened[data.getUint32(7, true)], opened[data.getUint32(14, true)]];
        asked.push(pair);
        return compare(pair, response, done);
    });
    const text = new TextEncoder().encode(head + source);
    const cap = 1 << 16;
    const ptr = vm.blood_alloc(text.length, 16) >>> 0;
    const out = vm.blood_alloc(cap, 16) >>> 0;
    new Uint8Array(vm.memory.buffer, ptr, text.length).set(text);
    const message = () => new TextDecoder().decode(new Uint8Array(vm.memory.buffer, out, cap)).split("\0")[0];
    const id = vm.lina_vm_compile(ptr, text.length, 0, out, cap);
    assert.notEqual(id, 0n, message());
    const status = vm.lina_vm_resume(id, 1n, 0, out, cap);
    new Uint8Array(vm.memory.buffer, out, cap).fill(0);
    vm.lina_vm_inspect(id, 0, 0, 0, out, cap);
    const summary = JSON.parse(message());
    vm.lina_vm_free(id);
    return { status, asked, opened, ...summary };
}

const answer = ([a, b], response, done) => {
    response.set([1, Number(a === b)]);
    done(2);
    return 0;
};

const equal = run(`
check open(1) == open(1)
check open(1) != open(2)
check !(open(1) == open(2))
check Box { f = open(1), n = 1 } == Box { f = open(1), n = 1 }
check Box { f = open(1), n = 1 } != Box { f = open(2), n = 1 }
check [open(1), open(2)] == [open(1), open(2)]
check [[open(1)], [open(2)]] != [[open(1)], [open(3)]]
check {"a": open(1)} == {"a": open(1)}
check {"a": open(3), "b": open(1)} == {"b": open(1), "a": open(3)}
check (open(1), 2) == (open(1), 2)
check Slot::Full(open(1)) == Slot::Full(open(1))
check Slot::Full(open(1)) != Slot::Empty
check [open(4), open(1)].contains(open(1))
check [open(4), open(1)].index_of(open(1)) == 1
check [open(1), open(2), open(1)].unique().len() == 2
check ([open(1), open(2)] - open(1)).len() == 1
let maybe: Frame? = open(1)
check maybe == open(1)
let d = {open(1): "one", open(2): "two"}
check d[open(2)] == "two"
d[open(1)] = "uno"
check d.len() == 2
let s: Set<Frame> = {open(1), open(1), open(5)}
check s.len() == 2
check s == {open(5), open(1)}
let taken = if open(7) == open(7) { "same" } else { "other" }
check taken == "same"
let many = [open(i % 20) for i in 0..60]
check many.unique().len() == 20
let by: {(int, Frame): int} = {:}
for i in 0..40 { by[(i, open(i))] = i; }
for k in 0..12 { for i in 0..40 { let _ = by[(i, open(i))]; } }
check by[(39, open(39))] == 39
let _ = by.remove((3, open(3)))
check by[(3, open(3))] == null
check by[(39, open(39))] == 39
check by.len() == 39
`, answer);
assert.deepEqual([equal.status, equal.failed, equal.fault], [0, 0, ""], JSON.stringify(equal).slice(0, 600));
assert.ok(equal.passed >= 27, String(equal.passed));

// The same handle is equal to itself without a question.
const self = run("let f = open(1)\ncheck f == f\ncheck [f] == [f]\n", answer);
assert.deepEqual([self.status, self.passed, self.asked.length], [0, 2, 0]);

// A host without the function (-3) leaves only the same handle equal.
const absent = run("let f = open(1)\ncheck f == f\ncheck f != open(1)\n", () => -3);
assert.deepEqual([absent.status, absent.passed, absent.failed], [0, 2, 0]);

// A failure to compare is a fault, and the program does nothing more to the host.
const broken = run("let same = open(1) == open(1)\nlet later = open(9)\n", (_pair, response, done) => {
    const why = new TextEncoder().encode("the frame is closed");
    response.set([4, why.length, 0, 0, 0, ...why]);
    done(5 + why.length);
    return 1;
});
assert.equal(broken.status, -3);
assert.match(JSON.stringify(broken), /the frame is closed/);
assert.deepEqual(broken.opened, [1, 1]);
const silent = run("let same = open(1) == open(1)\n", () => 0);
assert.equal(silent.status, -3);
// A reply that is no `bool` is a fault too, and not "the host has no such function".
for (const bytes of [[2, 1, 0, 0, 0, 0, 0, 0, 0], [1], [99, 1]]) {
    const odd = run("let same = open(1) == open(1)\n", (_pair, response, done) => { response.set(bytes); done(bytes.length); return 0; });
    assert.equal(odd.status, -3, String(bytes));
}
console.log("host handles: ok", equal.passed, "checks,", equal.asked.length, "questions");
