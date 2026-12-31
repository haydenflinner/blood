import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./runner.mjs";

const vm = load(readFileSync(process.argv[2]), undefined, 1 << 20,
  (_ctx, module, fn) => {
    assert.equal(module, 900);
    assert.equal(fn, 1);
    return 2;
  }).exports;
const source = readFileSync(process.argv[3], "utf8");
const capacity = 1 << 20;
const out = vm.blood_alloc(capacity, 16) >>> 0;
const session = [];

function bytes(n) {
  return Buffer.from(new Uint8Array(vm.memory.buffer, out, n));
}
function withInput(input, fn) {
  const data = typeof input === "string" ? Buffer.from(input) : input;
  const ptr = vm.blood_alloc(Math.max(1, data.length), 16) >>> 0;
  new Uint8Array(vm.memory.buffer, ptr, data.length).set(data);
  try { return fn(ptr, data.length); }
  finally { vm.blood_free(ptr, Math.max(1, data.length)); }
}
function compile(src) {
  new Uint8Array(vm.memory.buffer, out, capacity).fill(0);
  const id = withInput(src, (ptr, len) => vm.lina_vm_compile(ptr, len, 1, out, capacity));
  assert.notEqual(id, 0n, bytes(4096).toString().split("\0")[0]);
  session.push(id);
  return id;
}
function hash(id) {
  assert.equal(vm.lina_vm_state_hash(id, out, 32), 32);
  return bytes(32).toString("hex");
}
function pause(id) {
  assert.equal(vm.lina_vm_resume(id, 0n, 4, out, capacity), 1);
}
function exportState(id) {
  const n = vm.lina_vm_export_state_json(id, out, capacity);
  assert(n > 0, bytes(Math.abs(n)).toString());
  return bytes(n);
}
function importState(id, blob, cap = capacity) {
  return withInput(blob, (ptr, len) => {
    const n = vm.lina_vm_import_state_json(id, ptr, len, out, cap);
    return { n, json: n === 0 ? null : JSON.parse(bytes(Math.abs(n))) };
  });
}
function inspect(id, name) {
  const n = withInput(name, (ptr, len) => vm.lina_vm_inspect(id, 4, ptr, len, out, capacity));
  assert(n > 0);
  return JSON.parse(bytes(n)).value;
}

const a = compile(source), b = compile(source);
assert.equal(vm.lina_vm_state_hash(a, out, 31), 0);
assert.equal(vm.lina_vm_state_hash(0n, out, 32), -1);
pause(a);
pause(b);
const first = hash(a);
assert.equal(first, hash(b));
console.log(first);

const snap = vm.lina_vm_snapshot(a);
assert.notEqual(snap, 0n);
pause(a);
const second = hash(a);
assert.notEqual(second, first);
console.log(second);
assert.equal(vm.lina_vm_restore(a, snap), 0);
assert.equal(hash(a), first);

const wasmBlob = exportState(a);
const blob = process.argv[4] ? readFileSync(process.argv[4]) : wasmBlob;
assert.deepEqual(blob, wasmBlob);
assert.equal(vm.lina_vm_export_state_json(a, out, 1), 0);
const held = vm.lina_vm_export_state_held(a);
assert.equal(held, blob.length);
assert.equal(vm.lina_vm_take_reply(a, out, held - 1), 0);
assert.equal(vm.lina_vm_take_reply(a, out, held), held);
assert.deepEqual(bytes(held), wasmBlob);
assert.equal(vm.lina_vm_take_reply(a, out, held), 0);
assert.equal(vm.lina_vm_export_state_held(0n), -(2 ** 31));
const summary = vm.lina_vm_inspect_held(a, 0, 0, 0);
assert(summary > 0);
assert.equal(vm.lina_vm_take_reply(a, out, capacity), summary);
assert(JSON.parse(bytes(summary)).yielded);
const absent = withInput("absent", (ptr, len) => vm.lina_vm_call_held(a, 0n, ptr, len, 0, 0));
assert(absent < 0);
assert.equal(vm.lina_vm_take_reply(a, out, capacity), -absent);
const hook = "fn yield_frame() -> () @host(900, 1) { () }\n";
const updated = compile(source.replace("w.count += 1", "w.count += 2").replace(hook, "") + hook);
assert.equal(importState(updated, blob, 1).n, 0);
assert(importState(updated, blob).json.carried > 0);
pause(updated);
assert.match(inspect(updated, "world"), /^\[3,/);
pause(b);
const history = id => inspect(id, "world").match(/\[(\d+, \d+)\]\]$/)?.[1];
assert(history(b));
assert.equal(history(updated), history(b));
console.log(hash(updated));

const badType = compile(source.replace("let stamp = 11", 'let stamp = "11"'));
const fresh = hash(badType);
assert.match(importState(badType, blob).json.message, /type changed for global/);
assert.equal(hash(badType), fresh);

const badSite = compile(source.replace("@host(900, 1)", "@host(900, 2)"));
assert.match(importState(badSite, blob).json.message, /paused site/);
assert.equal(importState(badSite, "{}").json.code, "malformed");

const before = compile('struct Point { x: int, y: str }\nlet p = Point { x = 7, y = "north" }\n');
const after = compile('struct Point { y: str, x: int }\nlet p = Point { x = 0, y = "" }\n');
const badField = compile('struct Point { x: str, y: str }\nlet p = Point { x = "", y = "" }\n');
assert.equal(vm.lina_vm_resume(before, 0n, 0, out, capacity), 0);
const fields = exportState(before);
assert.match(importState(badField, fields).json.message, /changed field/);
assert.equal(importState(after, fields).json.carried, 1);
assert.equal(inspect(after, "p"), "[north, 7]");
for (const id of session) vm.lina_vm_free(id);
vm.lina_vm_snap_drop(snap);
vm.blood_free(out, capacity);
