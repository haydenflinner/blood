// `std::sys::eprint` in the Wasm VM: the text goes to the error output of the session, the program
// goes on, and a function of `std::sys` that needs a host is refused when the program is compiled.
//
// Each Lina file named after the module runs on the kits inside the module, and its checks must hold.
//
//   node lina/vm/embedded_kits_wasm_test.mjs lina_vm.wasm [FILE.lina ...]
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
const out = store(new Uint8Array(8192));
const text = () => new TextDecoder().decode(new Uint8Array(vm.memory.buffer, ...out)).split("\0")[0];

function run(source) {
    new Uint8Array(vm.memory.buffer, ...out).fill(0);
    const id = vm.lina_vm_compile(...store(source), 0, ...out);
    if (id === 0n) return {refused: text()};
    assert.equal(vm.lina_vm_resume(id, 0n, 0, ...out), 0);
    new Uint8Array(vm.memory.buffer, ...out).fill(0);
    assert(vm.lina_vm_inspect(id, 0, 0, 0, ...out) > 0);
    const seen = JSON.parse(text());
    vm.lina_vm_free(id);
    return seen;
}

/** The messages of the checks that failed when `source` ran. */
function failures(source) {
    const id = vm.lina_vm_compile(...store(source), 0, ...out);
    vm.lina_vm_resume(id, 0n, 0, ...out);
    new Uint8Array(vm.memory.buffer, ...out).fill(0);
    assert(vm.lina_vm_inspect(id, 10, 0, 0, ...out) > 0);
    const checks = JSON.parse(text());
    vm.lina_vm_free(id);
    return checks.map((check) => check.message ?? "").join("\n");
}

for (const source of [
    'std::sys::eprint(f"lost {1 + 1}")\nprint("on")',
    'use std::sys;\nfn warn(s: str) { sys::eprint(s) }\nwarn("lost 2")\nprint("on")',
    'use std::sys::{eprint};\neprint("lost 2")\nprint("on")',
    'sys::eprint("lost 2")\nprint("on")',
]) {
    const {stdout, stderr, fault, done} = run(source);
    assert.deepEqual({stdout, stderr, fault, done}, {stdout: "on\n", stderr: "lost 2\n", fault: "", done: true}, source);
}
assert.equal(run('use std::sys;\nprint(sys::args().len())\nsys::exit(3)\nprint("no")').exit_code, 3);
assert.match(run("use std::sys;\nprint(sys::pid())").refused, /lina\.sys\.sys_pid/);
// A `machine` block is explored in the module, and its check fails with the steps to the failure.
const counter = (top) => `
struct Count { n: int }
machine Counter {
    state: Count
    init { Count { n: 0 } }
    step inc(s: Count) -> Count { if s.n < ${top} { Count { n: s.n + 1 } } else { s } }
    invariant small(s: Count) -> bool { s.n < 2 }
}`;
const counted = (top) => { const {passed, failed, fault, refused} = run(counter(top)); return {passed, failed, fault, refused}; };
assert.deepEqual(counted(1), {passed: 1, failed: 0, fault: "", refused: undefined});
assert.deepEqual(counted(2), {passed: 0, failed: 1, fault: "", refused: undefined});
assert.match(failures(counter(2)), /machine `Counter`: invariant_violated \(3 states, max depth 2\).*\[2\] inc -> Count \{ n: 2 \}/s);
for (const file of process.argv.slice(3)) {
    const {passed, failed, fault, done, refused} = run(readFileSync(file, "utf8"));
    assert.deepEqual({refused, fault, done, failed}, {refused: undefined, fault: "", done: true, failed: 0}, file);
    assert(passed > 0, file);
    console.log(`${file}: ${passed} checks hold on Wasm`);
}
console.log("std::sys::eprint reached the error output on Wasm");
