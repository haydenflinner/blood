import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {load} from "./runner.mjs";

const vm = load(readFileSync(process.argv[2])).exports;
function store(data) {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    const ptr = vm.blood_alloc(bytes.length, 16) >>> 0;
    assert(ptr);
    new Uint8Array(vm.memory.buffer, ptr, bytes.length).set(bytes);
    return [ptr, bytes.length];
}
const source = store("let boot_draw = int::random(1000000007)\nfn draw() -> [int] { [boot_draw, int::random(1000000007)] }");
const name = store("draw");
const args = store(Uint8Array.of(7, 0, 0, 0, 0));
const out = store(new Uint8Array(2048));
const seed = 0x8123456789abcdefn;

function makeSession() {
    new Uint8Array(vm.memory.buffer, ...out).fill(0);
    const id = vm.lina_vm_compile(...source, 0, ...out);
    const diagnostic = new TextDecoder().decode(new Uint8Array(vm.memory.buffer, ...out)).split("\0")[0];
    assert.notEqual(id, 0n, diagnostic);
    return id;
}

function boot(id, initial) {
    assert.equal(vm.lina_vm_set_seed(id, initial), 0);
    assert.equal(vm.lina_vm_resume(id, 0n, 0, ...out), 0);
    assert.equal(vm.lina_vm_set_seed(id, initial), -2);
}

function collect(id) {
    return Array.from({length: 5}, () => {
        const result = vm.lina_vm_call(id, 0n, ...name, ...args, ...out);
        assert.equal(result, 23);
        return new Uint8Array(vm.memory.buffer, out[0], result).slice();
    });
}

assert.equal(vm.lina_vm_set_seed(0n, seed), -1);
let id = makeSession();
const beforeBoot = vm.lina_vm_snapshot(id);
assert.notEqual(beforeBoot, 0n);
boot(id, seed);
const first = collect(id);
const checkpoint = vm.lina_vm_snapshot(id);
assert.notEqual(checkpoint, 0n);
const afterCheckpoint = collect(id);
assert.equal(vm.lina_vm_restore(id, checkpoint), 0);
assert.deepEqual(collect(id), afterCheckpoint);
assert.equal(vm.lina_vm_restore(id, beforeBoot), 0);
boot(id, seed);
assert.deepEqual(collect(id), first);
vm.lina_vm_snap_drop(checkpoint);
vm.lina_vm_snap_drop(beforeBoot);
vm.lina_vm_free(id);

id = makeSession();
boot(id, seed);
assert.deepEqual(collect(id), first);
vm.lina_vm_free(id);

id = makeSession();
boot(id, seed ^ (1n << 63n));
assert.notDeepEqual(collect(id), first);
vm.lina_vm_free(id);
for (const buf of [source, name, args, out]) vm.blood_free(...buf);
console.log("seeded trace " + first.map(bytes => Buffer.from(bytes).toString("hex")).join(""));
console.log("Wasm resident RNG seeding, reboot and snapshot replay passed");
