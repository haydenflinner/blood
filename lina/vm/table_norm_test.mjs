import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./runner.mjs";

const bytes = readFileSync(process.argv[2]);
const evaluate = load(bytes);
for (const [name, count] of [["norm_size", 2], ["pga_composition", 5]]) {
    const source = readFileSync(new URL(`../examples/${name}.lina`, import.meta.url), "utf8");
    const result = evaluate.report(source);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.checks_passed, count, JSON.stringify(result));
}

function tableRows(request) {
    const data = new DataView(request.buffer, request.byteOffset, request.byteLength);
    const decoder = new TextDecoder();
    let offset = 4;
    const u32 = () => { const value = data.getUint32(offset, true); offset += 4; return value; };
    function value() {
        switch (data.getUint8(offset++)) {
            case 1: return data.getUint8(offset++) !== 0;
            case 2: { const n = data.getBigInt64(offset, true); offset += 8; return n; }
            case 3: { const n = data.getFloat64(offset, true); offset += 8; return n; }
            case 4: { const n = u32(); const s = decoder.decode(request.subarray(offset, offset + n)); offset += n; return s; }
            case 7: return Array.from({ length: u32() }, value);
            case 8: return Array.from({ length: u32() }, () => [value(), value()]);
            case 10: {
                u32(); // The enum slot is assigned by the checker.
                const kind = data.getUint16(offset, true);
                offset += 2;
                const payload = value();
                return [kind, payload];
            }
            default: assert.fail("Unexpected TLV tag in table constructor");
        }
    }
    assert.equal(data.getUint32(0, true), 1);
    const rows = value();
    assert.equal(offset, request.length);
    return rows;
}

let calls = 0;
const { exports: vm } = load(bytes, undefined, 1 << 20, (_ctx, module, hook, req, _bulk, resp, setLength) => {
    assert.equal(module, 29);
    assert.equal(hook, 121);
    assert.deepEqual(tableRows(req), [5, [
        [6, [["display name", [4, "Alicia"]], ["weight", [2, 5n]], ["enabled", [1, true]], ["time", [3, 1.5]]]],
        [6, [["display name", [4, "Meihui"]], ["weight", [2, 7n]], ["enabled", [1, false]], ["time", [3, 2.5]]]],
    ]]);
    const out = new DataView(resp.buffer, resp.byteOffset, resp.byteLength);
    out.setUint8(0, 6);
    out.setUint16(1, 1, true);
    out.setUint32(3, 121, true);
    setLength(7);
    calls++;
    return 0;
});
const source = new TextEncoder().encode(`
    let base = 4
    let frame = table {
        "display name" weight enabled time
        "Alicia" (base + 1) true 1.5s
        "Meihui", 7, false, 2.5s
    }
`);
const cap = 4096;
const p = vm.blood_alloc(source.length, 16) >>> 0;
const out = vm.blood_alloc(cap, 16) >>> 0;
new Uint8Array(vm.memory.buffer, p, source.length).set(source);
let session = 0n;
try {
    session = vm.lina_vm_compile(p, source.length, 0, out, cap);
    assert.notEqual(session, 0n, new TextDecoder().decode(new Uint8Array(vm.memory.buffer, out, cap)).split("\0")[0]);
    assert.equal(vm.lina_vm_resume(session, 1n, 0, out, cap), 0);
    assert.equal(calls, 1);
} finally {
    if (session) vm.lina_vm_free(session);
    vm.blood_free(out, cap);
    vm.blood_free(p, source.length);
}
console.log("Wasm table, norm, and PGA composition fixtures passed");
