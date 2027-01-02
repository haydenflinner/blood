import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./runner.mjs";

// Run beside the native fixtures against the staged Wasm artifact.
const bytes = readFileSync(process.argv[2]);
const run = load(bytes);
for (const [name, count] of [
    ["geometric_dot", 3], ["approx_records", 6], ["space_defaults", 5],
    ["interval_quotient", 12], ["bag_union", 3],
    ["dict_equality", 13], ["arc_trig", 8],
    ["nested_sets", 13], ["nested_sets_changed", 1],
    ["pact_laws", 13], ["pact_laws_records", 3],
    ["recur_loop", 2], ["string_tree", 4], ["regex_search", 9],
]) {
    const source = readFileSync(new URL(`../examples/${name}.lina`, import.meta.url), "utf8");
    const result = run.report(source);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.checks_passed, count, JSON.stringify(result));
}

const uuid = run.report(`
    use std::Uuid;
    let id = Uuid::parse("017f22e2-79b0-7cc3-98c4-dc0c0c07398f")!
    check id.to_ulid().len() == 26
    check Uuid::from_ulid(id.to_ulid())! == id
`);
assert.deepEqual([uuid.ok, uuid.checks_passed], [true, 2], JSON.stringify(uuid));

const broken = run.report(`
    pact Flip { fn flipped(self) -> Self; check back |x| x.flipped().flipped() == x }
    impl Flip for int { fn flipped(self) -> int { self + 1 } }
`);
assert.equal(broken.ok, false, JSON.stringify(broken));
assert.match(JSON.stringify(broken), /law Flip for int: back.*fails for x = 0/);

const hooks = [];
const decoder = new TextDecoder();
const { exports: vm } = load(bytes, undefined, 1 << 20, (_ctx, module, fn, req, _bulk, response, setLen) => {
    assert.equal(module, 29);
    hooks.push(fn);
    const input = new DataView(req.buffer, req.byteOffset, req.byteLength);
    let slot;
    let tag = 2;
    if (fn === 2) {
        assert.equal(input.getUint32(0, true), 2);
        tag = 1;
        slot = 300 + hooks.filter(id => id === 2).length;
    } else if (fn === 122 || fn === 106) {
        assert.equal(input.getUint32(0, true), 2);
        assert.equal(req.length, 18);
        assert.deepEqual([input.getUint8(4), input.getUint16(5, true)], [6, 1]);
        assert.deepEqual([input.getUint8(11), input.getUint16(12, true)], [6, 1]);
        assert.deepEqual([input.getUint32(7, true), input.getUint32(14, true)], [301, 302]);
        tag = 1;
        slot = 300 + fn;
    } else if (fn === 10 || fn === 15) {
        assert.equal(input.getUint32(0, true), 1);
        assert.equal(input.getUint8(4), 4);
        assert.equal(input.getUint32(5, true), req.length - 9);
        assert.equal(decoder.decode(req.subarray(9)), fn === 10 ? "status" : "open");
        slot = fn === 10 ? 201 : 202;
    } else {
        assert.ok(fn === 34 || fn === 35);
        assert.equal(input.getUint32(0, true), 2);
        assert.equal(req.length, 18);
        assert.deepEqual([input.getUint8(4), input.getUint16(5, true)], [6, 2]);
        assert.deepEqual([input.getUint8(11), input.getUint16(12, true)], [6, 2]);
        assert.deepEqual([input.getUint32(7, true), input.getUint32(14, true)],
            fn === 34 ? [201, 202] : [202, 201]);
        slot = 200 + fn;
    }
    const output = new DataView(response.buffer, response.byteOffset, response.byteLength);
    output.setUint8(0, 6);
    output.setUint16(1, tag, true);
    output.setUint32(3, slot, true);
    setLen(7);
    return 0;
});

const source = new TextEncoder().encode(`
    use std::polars::*;
    let equal = col("status") == "open"
    let different = "open" != col("status")
    let a = from_json("[]")!
    let b = from_json("[]")!
    let joined = a ∪ b
    let shared = a ∩ b
`);
const capacity = 4096;
const ptr = vm.blood_alloc(source.length, 16) >>> 0;
const out = vm.blood_alloc(capacity, 16) >>> 0;
new Uint8Array(vm.memory.buffer, ptr, source.length).set(source);
let session = 0n;
try {
    new Uint8Array(vm.memory.buffer, out, capacity).fill(0);
    session = vm.lina_vm_compile(ptr, source.length, 0, out, capacity);
    assert.notEqual(session, 0n, decoder.decode(new Uint8Array(vm.memory.buffer, out, capacity)).split("\0")[0]);
    assert.equal(vm.lina_vm_resume(session, 1n, 0, out, capacity), 0);
    assert.deepEqual(hooks, [10, 15, 34, 15, 10, 35, 2, 2, 122, 106]);
} finally {
    if (session) vm.lina_vm_free(session);
    vm.blood_free(out, capacity);
    vm.blood_free(ptr, source.length);
}
console.log("Pact defaults, intervals, bag operators, and existing browser operations passed on Wasm");
