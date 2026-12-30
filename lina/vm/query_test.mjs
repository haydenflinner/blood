import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./runner.mjs";

const bytes = readFileSync(process.argv[2]);
const encode = new TextEncoder();
const decode = new TextDecoder();

function handle(tag) {
    return Uint8Array.of(6, tag, 0, 1, 0, 0, 0);
}

function text(value) {
    const chars = encode.encode(value);
    return Uint8Array.of(4, chars.length, 0, 0, 0, ...chars);
}

function session(code, expected) {
    const observed = [];
    const { exports: vm } = load(bytes, undefined, 1 << 20, (_ctx, module, hook, request, _bulk, out, len) => {
        assert.equal(module, 29);
        observed.push(hook);
        const step = expected[observed.length - 1];
        assert.ok(step, JSON.stringify(observed));
        assert.equal(hook, step[0], JSON.stringify(observed));
        const data = step[1];
        if (hook === 10) assert.equal(decode.decode(request.subarray(9)), step[2]);
        if (hook === 12) assert.equal(new DataView(request.buffer, request.byteOffset).getBigInt64(5, true), step[2]);
        out.set(data);
        len(data.length);
        return 0;
    });
    const source = encode.encode(code);
    const ptr = vm.blood_alloc(source.length, 16) >>> 0;
    const cap = 4096;
    const out = vm.blood_alloc(cap, 16) >>> 0;
    new Uint8Array(vm.memory.buffer, ptr, source.length).set(source);
    let id = 0n;
    try {
        id = vm.lina_vm_compile(ptr, source.length, 0, out, cap);
        assert.notEqual(id, 0n, decode.decode(new Uint8Array(vm.memory.buffer, out, cap)).split("\0")[0]);
        assert.equal(vm.lina_vm_resume(id, 1n, 0, out, cap), 0);
        assert.deepEqual(observed, expected.map(step => step[0]));
    } finally {
        if (id) vm.lina_vm_free(id);
        vm.blood_free(out, cap);
        vm.blood_free(ptr, source.length);
    }
}

session(`
    use std::polars::*;
    fn by_threshold(df: DataFrame, limit: int) -> DataFrame {
        query { from df filter grade > $limit }
    }
    let result = by_threshold(from_json("[]")!, 3)
`, [[2, handle(1)], [10, handle(2), "grade"], [12, handle(2), 3n], [30, handle(2)], [48, handle(1)]]);

session(`
    use std::polars::*;
    let result = query z { from_json("[]")! select grade }
`, [
    [2, handle(1)],
    [43, Uint8Array.of(7, 1, 0, 0, 0, ...text("grade"))],
    [12, handle(2), 1n],
    [18, handle(2)],
    [50, handle(1)],
    [10, handle(2), "grade"],
    [10, handle(2), "⟨w⟩"],
    [49, handle(1)],
    [75, Uint8Array.of(7, 1, 0, 0, 0, ...handle(1))],
]);

console.log("Plain query splicing and Z-set lifting, projection and consolidation passed on Wasm");
