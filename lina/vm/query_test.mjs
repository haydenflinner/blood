import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./runner.mjs";

const bytes = readFileSync(process.argv[2]);
const encode = new TextEncoder();
const decode = new TextDecoder();

function handle(tag, id = 1) {
    return Uint8Array.of(6, tag, 0, id, 0, 0, 0);
}

function text(value) {
    const chars = encode.encode(value);
    return Uint8Array.of(4, chars.length, 0, 0, 0, ...chars);
}

function session(code, expected, checks = 0) {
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
        if (hook === 13) assert.equal(new DataView(request.buffer, request.byteOffset).getFloat64(5, true), step[2]);
        if (Array.isArray(step[2])) {
            const [left, right] = step[2];
            const tag = step[3] ?? 2;
            const header = hook === 75 ? [1, 0, 0, 0, 7, 2, 0, 0, 0] : [2, 0, 0, 0];
            assert.deepEqual(request, Uint8Array.of(...header, ...handle(tag, left), ...handle(tag, right)));
        }
        if (step[2] instanceof Uint8Array) assert.deepEqual(request, step[2]);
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
        const n = vm.lina_vm_inspect(id, 0, ptr, 0, out, cap);
        assert.ok(n > 0);
        const summary = JSON.parse(decode.decode(new Uint8Array(vm.memory.buffer, out, n)));
        assert.equal(summary.passed, checks);
        assert.equal(summary.failed, 0);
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

const textTests = [[2, handle(1)]];
for (const [at, hook, part] of [[2, 78, "An"], [4, 79, "na"], [6, 80, "n.n"]])
    textTests.push([10, handle(2, at), "name"], [hook, handle(2, at + 1), Uint8Array.of(2, 0, 0, 0, ...handle(2, at), ...text(part))]);
session(`
    use std::polars::*;
    let df = from_json("[]")!
    let head = col("name").str_starts_with("An")
    let tail = col("name").str_ends_with("na")
    let inner = col("name").str_contains("n.n")
`, textTests);
session(`
    use std::polars::*;
    fn named(df: DataFrame, tail: str) -> DataFrame {
        query { from df filter starts_with(name, "An") filter ends_with(name, $tail) filter contains(name, "n") }
    }
    let result = named(from_json("[]")!, "na")
`, [
    [2, handle(1)],
    [10, handle(2, 2), "name"], [78, handle(2, 3), Uint8Array.of(2, 0, 0, 0, ...handle(2, 2), ...text("An"))], [48, handle(1, 4)],
    [10, handle(2, 5), "name"], [79, handle(2, 6), Uint8Array.of(2, 0, 0, 0, ...handle(2, 5), ...text("na"))], [48, handle(1, 7)],
    [10, handle(2, 8), "name"], [80, handle(2, 9), Uint8Array.of(2, 0, 0, 0, ...handle(2, 8), ...text("n"))], [48, handle(1, 10)],
]);

console.log("Polars text tests reached their hooks from methods and query clauses on Wasm");

console.log("Plain query splicing and Z-set lifting, projection and consolidation passed on Wasm");

session(`
    use std::polars::{col}
    let slice = 3
    let a = col("a") > 0
    let b = col("slice") == slice
    let c = 4.5 / col("metric")
    let d = (col("reading") - 2.5) * 3
`, [
    [10, handle(2, 1), "a"], [12, handle(2, 2), 0n], [30, handle(2, 3), [1, 2]],
    [10, handle(2, 4), "slice"], [12, handle(2, 5), 3n], [34, handle(2, 6), [4, 5]],
    [13, handle(2, 7), 4.5], [10, handle(2, 8), "metric"], [29, handle(2, 9), [7, 8]],
    [10, handle(2, 10), "reading"], [13, handle(2, 11), 2.5], [27, handle(2, 12), [10, 11]],
    [12, handle(2, 13), 3n], [28, handle(2, 14), [12, 13]],
]);

console.log("Polars int and float lifting passed on Wasm");

session(`
    use std::polars::{from_json}
    let a = from_json("[]")!
    let b = from_json("[]")!
    let changes = (Δ (∫ stream([a, b]))).list()
    check changes.len() == 1
`, [
    [2, handle(1, 1)],
    [2, handle(1, 2)],
    [75, Uint8Array.of(7, 2, 0, 0, 0, ...handle(1, 1), ...handle(1, 3)), [1, 2], 1],
    [74, handle(1, 4), [3, 1], 1],
], 1);

console.log("Polars-backed Stream forward difference passed on Wasm");

// `rows()?` decodes into the record type that the function returns.
session(`
    use std::polars::*;
    struct Entry { search_value: str, search_rank: int }
    fn entries() -> [Entry]! {
        let df = from_csv("search_value,search_rank\\nLina,4\\n")?;
        df.rows()?
    }
    check entries()![0].search_rank == 4
`, [
    [1, handle(1)],
    [40, Uint8Array.of(7, 1, 0, 0, 0, 8, 2, 0, 0, 0,
        ...text("search_value"), ...text("Lina"),
        ...text("search_rank"), 2, 4, 0, 0, 0, 0, 0, 0, 0)],
], 1);

console.log("Rows decoded into the record type of the returning function on Wasm");
