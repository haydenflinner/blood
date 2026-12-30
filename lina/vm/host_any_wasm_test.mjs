import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./runner.mjs";

const bytes = readFileSync(process.argv[2]);
const plain = load(bytes);
const wrap = readFileSync(new URL("../examples/bounded_wrap.lina", import.meta.url), "utf8");
assert.equal(plain.report(wrap).checks_passed, 7);
const atoms = readFileSync(new URL("../examples/absolve_atom.lina", import.meta.url), "utf8");
const atomResult = plain.report(atoms);
assert.equal(atomResult.checks_passed, 4, JSON.stringify(atomResult));

const decoder = new TextDecoder();
let calls = 0;
const { exports: vm } = load(bytes, undefined, 1 << 20, (_ctx, module, fn, req, bulk, response, done) => {
    assert.deepEqual([module, fn, bulk.length], [900, 7, 0]);
    const data = new DataView(req.buffer, req.byteOffset, req.byteLength);
    let pos = 0;
    const byte = () => data.getUint8(pos++);
    const count = () => {
        const n = data.getUint32(pos, true);
        pos += 4;
        return n;
    };
    function read() {
        switch (byte()) {
            case 0: return null;
            case 1: return byte() === 1;
            case 2: {
                const n = data.getBigInt64(pos, true);
                pos += 8;
                return n;
            }
            case 3: {
                const n = data.getFloat64(pos, true);
                pos += 8;
                return n;
            }
            case 4: {
                const size = count();
                const text = decoder.decode(req.subarray(pos, pos + size));
                pos += size;
                return text;
            }
            case 7: return Array.from({ length: count() }, read);
            case 8: return Object.fromEntries(Array.from({ length: count() }, () => [read(), read()]));
            default: throw new Error("Unexpected TLV tag");
        }
    }
    assert.equal(count(), 2);
    assert.deepEqual(read(), [{
        kind: "group",
        $variant: "Group",
        children: [{ kind: "rect", $variant: "Rect", x: 2, fill: { r: 255n, alpha: 0.5 } },
            { kind: "point", $variant: "Point", 0: 3, 1: 4 }, { kind: "empty", $variant: "Empty" }],
        labels: { title: "demo", missing: null },
    }]);
    assert.equal(read(), true);
    assert.equal(pos, req.length);
    response.set([1, 1]);
    done(2);
    calls++;
    return 0;
});

const source = readFileSync(new URL("host_any_fixture.lina", import.meta.url));
const cap = 4096;
const ptr = vm.blood_alloc(source.length, 16) >>> 0;
const out = vm.blood_alloc(cap, 16) >>> 0;
new Uint8Array(vm.memory.buffer, ptr, source.length).set(source);
let session = 0n;
try {
    session = vm.lina_vm_compile(ptr, source.length, 0, out, cap);
    const message = () => decoder.decode(new Uint8Array(vm.memory.buffer, out, cap)).split("\0")[0];
    assert.notEqual(session, 0n, message());
    assert.equal(vm.lina_vm_resume(session, 1n, 0, out, cap), 0, message());
    assert.equal(calls, 2);
} finally {
    if (session) vm.lina_vm_free(session);
    vm.blood_free(out, cap);
    vm.blood_free(ptr, source.length);
}
console.log("Bounded wrap and HostAny wire checks passed on Wasm");
