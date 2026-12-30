import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "./runner.mjs";

const [wasm, fixture, native] = process.argv.slice(2);
const vm = load(readFileSync(wasm)).exports;
const source = readFileSync(fixture);
const capacity = 1 << 17;
const out = vm.blood_alloc(capacity, 16) >>> 0;

function bytes(n) {
    return Buffer.from(new Uint8Array(vm.memory.buffer, out, n));
}

function withInput(input, action) {
    const data = Buffer.from(input);
    const ptr = vm.blood_alloc(data.length, 16) >>> 0;
    new Uint8Array(vm.memory.buffer, ptr, data.length).set(data);
    try { return action(ptr, data.length); }
    finally { vm.blood_free(ptr, data.length); }
}

function compile() {
    new Uint8Array(vm.memory.buffer, out, capacity).fill(0);
    const id = withInput(source, (ptr, len) => vm.lina_vm_compile(ptr, len, 0, out, capacity));
    assert.notEqual(id, 0n, bytes(4096).toString().split("\0")[0]);
    return id;
}

function observe(id, part, nativeName) {
    const n = vm[`lina_vm_coverage_${part}_json`](id, out, capacity);
    assert(n > 0);
    const result = bytes(n);
    if (native && nativeName) assert.deepEqual(result, readFileSync(join(native, `${nativeName}.json`)));
    return JSON.parse(result);
}

function trial(id) {
    const args = Buffer.alloc(22);
    args.writeUInt32LE(2);
    args[4] = args[13] = 2;
    args.writeBigInt64LE(5n, 5);
    args.writeBigInt64LE(10n, 14);
    const n = withInput("choose", (name, nameLen) => withInput(args,
        (ptr, len) => vm.lina_vm_call(id, 0n, name, nameLen, ptr, len, out, capacity)));
    assert.equal(n, 9);
    assert.equal(bytes(n).readBigInt64LE(1), 10n);
}

const id = compile();
const plan = observe(id, "plan", "plan");
const unseen = plan.probes.find(p => p.kind === "call" && p.detail === "unseen");
assert(unseen);
assert.equal(source.subarray(unseen.span.start, unseen.span.end).toString(), "unseen()");
const decision = plan.probes.find(p => p.kind === "decision" && p.detail === "if" && p.conditions.length === 2);
assert(decision);
assert.equal(source.subarray(decision.span.start, decision.span.end).toString(), "x > 2 && m.n < 7");
assert.equal(decision.span.path, "<page>");

assert.equal(vm.lina_vm_coverage_control(id, 1, 1), 0);
assert.equal(vm.lina_vm_resume(id, 0n, 0, out, capacity), 0);
const report = observe(id, "report", "checks");
assert.equal(report.hits[unseen.id].hits, 0);
assert.equal(report.hits[decision.id].yes, 1);
assert.equal(report.hits[decision.id].no, 2);
assert.deepEqual(report.rows.filter(r => r.decision === decision.id).map(r => [r.mask, r.outcome]),
    [[[0, -1], false], [[1, 1], true], [[1, 0], false]]);
const fieldHits = kind => plan.probes.filter(p => p.kind === kind && p.detail === "Meter.n")
    .map(p => report.hits[p.id].hits);
assert(fieldHits("read").some(n => n > 0));
assert.deepEqual(fieldHits("write").sort(), [1, 3]);
const compare = plan.probes.find(p => p.kind === "comparison" && p.decision === decision.id && p.condition === 1);
assert(compare);
assert(report.comparisons.some(c => c.probe === compare.id && c.lhs === "10" && c.rhs === "7" && c.distance === 3));

assert.equal(vm.lina_vm_coverage_control(id, 1, 1), 0);
trial(id);
const first = observe(id, "report", "trial");
const novelty = report => report.rows.map(r => [r.decision, r.mask, r.outcome]);
const saved = JSON.stringify(novelty(first));
assert.equal(vm.lina_vm_coverage_control(id, 0, 0), 0);
trial(id);
assert.deepEqual(observe(id, "report"), first);

const replay = compile();
assert.deepEqual(observe(replay, "plan"), plan);
assert.equal(vm.lina_vm_resume(replay, 0n, 0, out, capacity), 0);
assert.equal(vm.lina_vm_coverage_control(replay, 1, 1), 0);
trial(replay);
const resumed = observe(replay, "report");
assert.deepEqual(novelty(resumed), JSON.parse(saved));
assert.deepEqual(resumed, first);

vm.lina_vm_free(replay);
vm.lina_vm_free(id);
vm.blood_free(out, capacity);
console.log("Wasm plan, check report, and campaign trial match C11");
