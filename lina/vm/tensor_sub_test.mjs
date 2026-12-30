import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./runner.mjs";

// A host tensor kit without a subtraction hook gains `a - b` from the hooks it has.
const kit = `
pub struct Tensor {}
impl Tensor {
    pub fn expand(self, shape: [int]) -> Tensor! @host(30, 26);
    pub fn neg(self) -> Tensor! @host(30, 46);
    pub fn shape(self) -> [int] @host(30, 64);
    pub fn squeeze(self, dim: int) -> Tensor! @host(30, 73);
    pub fn sum_dim(self, dim: int) -> Tensor! @host(30, 75);
    pub fn at(self, i: int) -> int! @host(30, 90);
}
pub fn iota(shape: [int]) -> Tensor! @host(30, 5);
pub fn stack(tensors: [Tensor], dim: int) -> Tensor! @host(30, 8);
`;
const code = `
use std::tensor::*;
let a = iota([2, 3])!
let same = a - a
check same.shape() == [2, 3] && same.at(5)! == 0
let row = std::tensor::iota([3])!
let wide = a - row
check wide.shape() == [2, 3]
check wide.at(0)! == 0 && wide.at(3)! == 3 && wide.at(5)! == 3
let back = row - a
check back.shape() == [2, 3] && back.at(3)! == -3
`;

const slots = [];
const size = shape => shape.reduce((n, d) => n * d, 1);
const tensor = (shape, data) => ({ shape, data });
const hooks = {
    5: ([shape]) => tensor(shape, Array.from({ length: size(shape) }, (_, i) => i)),
    8: ([parts, dim]) => {
        assert.equal(dim, 0);
        for (const part of parts) assert.deepEqual(part.shape, parts[0].shape);
        return tensor([parts.length, ...parts[0].shape], parts.flatMap(part => part.data));
    },
    26: ([t, shape]) => {
        const lead = shape.length - t.shape.length;
        const data = Array.from({ length: size(shape) }, (_, flat) => {
            let from = 0;
            let stride = 1;
            for (let d = shape.length - 1; d >= 0; d--) {
                const at = flat % shape[d];
                flat = (flat - at) / shape[d];
                if (d >= lead) {
                    const own = t.shape[d - lead];
                    if (own !== 1) from += at * stride;
                    stride *= own;
                }
            }
            return t.data[from];
        });
        return tensor(shape, data);
    },
    46: ([t]) => tensor(t.shape, t.data.map(x => -x)),
    64: ([t]) => t.shape,
    73: ([t, dim]) => { assert.deepEqual([dim, t.shape[0]], [0, 1]); return tensor(t.shape.slice(1), t.data); },
    75: ([t, dim]) => {
        assert.equal(dim, 0);
        const step = size(t.shape.slice(1));
        const data = Array.from({ length: step }, (_, i) => {
            let sum = 0;
            for (let at = i; at < t.data.length; at += step) sum += t.data[at];
            return sum;
        });
        return tensor([1, ...t.shape.slice(1)], data);
    },
    90: ([t, i]) => t.data[i],
};

function decodeArgs(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 4;
    const value = () => {
        const tag = view.getUint8(at++);
        if (tag === 2) { at += 8; return Number(view.getBigInt64(at - 8, true)); }
        if (tag === 6) { at += 6; return slots[view.getUint32(at - 4, true)]; }
        assert.equal(tag, 7);
        at += 4;
        return Array.from({ length: view.getUint32(at - 4, true) }, value);
    };
    return Array.from({ length: view.getUint32(0, true) }, value);
}

function encode(view, at, value) {
    if (Array.isArray(value)) {
        view.setUint8(at, 7);
        view.setUint32(at + 1, value.length, true);
        return value.reduce((next, x) => encode(view, next, x), at + 5);
    }
    if (typeof value === "number") {
        view.setUint8(at, 2);
        view.setBigInt64(at + 1, BigInt(value), true);
        return at + 9;
    }
    view.setUint8(at, 6);
    view.setUint16(at + 1, 1, true);
    view.setUint32(at + 3, slots.push(value) - 1, true);
    return at + 7;
}

const { exports: vm } = load(readFileSync(process.argv[2]), undefined, 1 << 20, (_ctx, module, hook, request, _bulk, out, len) => {
    assert.equal(module, 30);
    const result = hooks[hook](decodeArgs(request));
    len(encode(new DataView(out.buffer, out.byteOffset, out.byteLength), 0, result));
    return 0;
});

const put = text => {
    const bytes = new TextEncoder().encode(text);
    const ptr = vm.blood_alloc(bytes.length, 16) >>> 0;
    new Uint8Array(vm.memory.buffer, ptr, bytes.length).set(bytes);
    return [ptr, bytes.length];
};
const cap = 4096;
const out = vm.blood_alloc(cap, 16) >>> 0;
const read = n => new TextDecoder().decode(new Uint8Array(vm.memory.buffer, out, n ?? cap)).split("\0")[0];
assert.equal(vm.lina_vm_register_kit(...put("/std/tensor.lina"), ...put(kit)), 0);
const page = put(code);
const id = vm.lina_vm_compile(...page, 0, out, cap);
assert.notEqual(id, 0n, read());
assert.equal(vm.lina_vm_resume(id, 1n, 0, out, cap), 0, read());
const summary = JSON.parse(read(vm.lina_vm_inspect(id, 0, page[0], 0, out, cap)));
assert.deepEqual([summary.passed, summary.failed], [4, 0], JSON.stringify(summary));
vm.lina_vm_free(id);
console.log("Tensor subtraction with and without broadcasting passed on Wasm");
