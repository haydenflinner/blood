// Headless Wasm host. The timer starts with module bytes already in memory.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { load, plugin } from "./runner.mjs"

const bytes = readFileSync(process.argv[2])
const rows = 1025
const program = [16777729, 131586, 4278649347] // golden assembly in vm.lina
let calls = 0
let lastLength
function lina_plugin(id, method, request, size, ptr, n) {
    calls++
    lastLength = n
    if (size || id !== 7n || method !== 255) return 1
    if (n) new Float64Array(vm.memory.buffer, ptr >>> 0, n)[0]++
    return 0
}

const page = dirname(process.argv[2])
const example = name => readFileSync(join(page, name + ".lina"), "utf8")
const counter = example("counter")
let dispatched = 0
const cold = performance.now()
const source = load(bytes, (...args) => {
    dispatched++
    return plugin(...args)
})
const first = source(counter)
const elapsed = performance.now() - cold
assert.deepEqual(first, { ok: true, message: "7\n56.0\nok: 6 checks\n" })
assert.equal(dispatched, 1)
const begin = performance.now()
for (let i = 0; i < 100; i++) assert.equal(source(counter).message, first.message)
const average = (performance.now() - begin) * 10
assert.equal(dispatched, 101)
console.log(`source cold ${elapsed.toFixed(3)} ms, warm ${average.toFixed(3)} us`)
for (const [name, n] of [["timer",7], ["countdown",7], ["units",8], ["kinematics",6], ["browser_kits",16], ["compiler_edges",5], ["dynamic_pact",4]]) {
    assert.deepEqual(source(example(name)), { ok: true, message: `ok: ${n} checks\n` })
}
const browserKits = source.report(example("browser_kits"))
assert.equal(browserKits.ok, true)
assert.equal(browserKits.checks_passed, 16)
assert.equal(browserKits.events[0].name, "(v + v).x ≈ 6.0")
for (const [name, n] of [["contextual_decimal", 13], ["decimal_type", 24]]) {
    const result = source.report(example(name))
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.checks_passed, n)
}
const exactTs = source.ejectLive("decimal.lina", "pub fn sum(x: dec) -> dec { x + 2.20 }")
assert.match(exactTs, /__linaDecimal\.add\(x, "2\.20"\)/)
for (const [name, count] of [["decimal_from_text", 4], ["decimal_from_int", 4], ["decimal_quantities", 9]]) {
    const result = source.report(example(name))
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics))
    assert.equal(result.checks_passed, count)
}
assert.equal(source.check("let price: dec<usd> = 1.10lb").ok, false)
assert.equal(source.check("let price: dec<usd> = 1.10usd\ncheck price + 1.00lb == 2.10usd").ok, false)
for (const bad of ["let =", "check 2", "check false", "print(1 ~/ 0)", "print([1][-1])"]) {
    assert.equal(source(bad).ok, false)
}
assert.deepEqual(source(counter), first)

const checked = source.check(counter)
assert.equal(checked.ok, true)
assert.equal(dispatched, 102)
assert.equal(source.check("check 2").ok, false)
const reported = source.report('print(42)\ncheck 1 == 2\ncheck 2 == 2')
assert.equal(reported.ok, false)
assert.equal(reported.checks_passed, 1)
assert.equal(reported.checks_failed, 1)
assert.deepEqual(reported.events[0], {kind: "print", text: "42", value: 42})
assert.equal(reported.events[1].name, "1 == 2")
assert.equal(reported.events[2].ok, true)

const child = source.report(`use std::vm;
let child = vm::run_source("check 1 + 1 == 3")
check !child.ok
check child.checks[0].label == "1 + 1 == 3"
check child.checks_failed == 1
check child.ops_used > 0`)
assert.equal(child.ok, true)
assert.equal(child.checks_passed, 4)

assert.deepEqual(source(example("quantity_pacts")), {ok: true, message: "ok: 9 checks\n"})
assert.deepEqual(source(example("indirect_inout")), {ok: true, message: "ok: 3 checks\n"})
assert.deepEqual(source(example("polars_cell_compare")), {ok: true, message: "ok: 8 checks\n"})
const genericSum = "fn sum<T: Add<Out = T>>(a: T, b: T) -> T { a + b }\n"
for (const operands of ["1.0px, 1.0s", "1.0px↔, 1.0px↕"]) {
    assert.equal(source.check(genericSum + `let bad = sum(${operands})`).ok, false)
}

assert.deepEqual(source(example("time_iana_zones")), {ok: true, message: "ok: 4 checks\n"})

const borrowed = `extern service Host {
    fn invoke(h: u64, op: u32, req: span<u8>, inout data: span<float>) -> i32 = "lina_plugin"
}
fn patch(inout xs: span<float>) -> i32 {
    let bytes: [u8] = [1, 10, 20, 3]
    Host.invoke(18446744073709551615u64, 4294967295u32, bytes[1..3], &xs[1..2])
}
fn update(xs: [float]) -> [float] {
    let status = patch(&xs)
    if status != 0i32 { return [] }
    xs
}
let original = [2.0, 3.0, 4.0]
let updated = update(original)
check original[1] == 3.0
check updated.len() == 3 && updated[0] == 2.0 && updated[1] == 7.0 && updated[2] == 4.0`
let visits = 0
const hosted = load(bytes, (id, method, data, request) => {
    visits++
    assert.equal(id, (1n << 64n) - 1n)
    assert.equal(method, 0xffffffff)
    assert.deepEqual([...request], [10,20])
    assert.deepEqual([...data], [3])
    assert.throws(() => hosted("check true"), /reenter/)
    data[0] = 7
    return 0
})
assert.equal(hosted.check(borrowed).ok, true)
assert.equal(visits, 0)
assert.equal(hosted(borrowed).ok, true)
assert.equal(visits, 1)
assert.equal(source(borrowed).ok, false)
assert.equal(hosted(`use std::vm; let result = vm::run_source(${JSON.stringify(borrowed)})\ncheck !result.ok`).ok, true)
assert.equal(visits, 1)

// Native closures now exercise both a process import and a regex call.
// Check both boundaries independently, then run pure escaping closures.
const nativeClosures = source(example("closures"))
assert.equal(nativeClosures.ok, false)
assert.match(nativeClosures.message, /module `process` is not imported/)
assert.deepEqual(source('check re"[0-9]".is_match("7")'), {
    ok: false, message: "refused at byte 0: native host binding denied\n"
})
assert.deepEqual(source(`
fn adder(n: int) -> (int) -> int { |x| x + n }
let four = adder(4)
check four(2) == 6
check adder(3)(5) == 8
check four(9) == 13
`), {ok: true, message: "ok: 3 checks\n"})

// The example launchers open native windows. In this host, deliver the same
// initial model's outline over the browser plugin.
const headlessFrame = `
extern service BrowserFrame {
    fn send(handle: u64, method: u32, request: span<u8>, inout data: span<float>) -> i32 = "lina_plugin"
}
fn browser_frame(outline: str) -> () {
    let data: [float] = []
    let request = for b in outline.bytes() collect b.to_u8()
    let _ = BrowserFrame.send(1u64, 1u32, request, &data)
}
`
function headlessExample(name) {
    const text = example(name)
    if (!name.startsWith("ui-")) return text
    const launcher = /^ui::run(?:_ticking)?\("[^"]+", (\w+).*\)$/m
    assert.match(text, launcher, name)
    return text.replace(launcher, "browser_frame(ui::outline($1))") + headlessFrame
}

// Vary the actual editor text. Include parsing, checking, lowering, model
// updates, view construction and the host's UTF-8 decode in every sample.
for (const [name, checks] of [["escapes",7], ["bitwise_and_floor_div",7], ["str_members",36], ["roster",10], ["collect",22], ["iteration",17], ["enum_methods",15], ["tuples",38], ["dict_members",26], ["expr_eval",8],  ["dicts",25], ["fallible",31], ["ui-counter",7], ["ui-timer",8], ["ui-crud",17], ["ui-todo",16], ["ui-temperature",16], ["ui-flight",24], ["ui-circles",24], ["ui-cells",24]]) {
    const text = headlessExample(name)
    let frame = ""
    let delivered = 0
    const latencies = []
    const start = performance.now()
    const run = load(bytes, (handle, method, data, request) => {
        const status = plugin(handle, method, data, request)
        if (status === 0 && handle === 1n) {
            frame = new TextDecoder().decode(request)
            delivered = performance.now()
        }
        return status
    })
    const result = run(text)
    const first = performance.now() - start
    assert.deepEqual(result, {ok: true, message: `ok: ${checks} checks\n`}, name + ": " + result.message)
    if (name.startsWith("ui-")) assert.match(frame, /heading /)
    const edited = text.replace("Clicks", "Presses").replace(/heading\("([^"]+)"\)/, 'heading("$1 edited")') + "\n"
    const warm = performance.now()
    for (let i = 0; i < 100; i++) {
        const edit = performance.now()
        assert.equal(run(i % 2 ? edited : text).ok, true)
        if (name.startsWith("ui-")) {
            assert(delivered >= edit)
            latencies.push((delivered - edit) * 1000)
        }
    }
    if (latencies.length) {
        latencies.sort((a,b) => a-b)
        console.log(`${name} edit to host frame p50 ${latencies[49].toFixed(2)} us, p95 ${latencies[94].toFixed(2)} us`)
    }
    if (name === "ui-counter") assert.match(frame, /heading "Presses"/)
    console.log(`${name} first ${first.toFixed(3)} ms, warm ${((performance.now() - warm) * 10).toFixed(3)} us`)
}

// Pass standalone host modules after vm.wasm to include them in the proof.
for (const path of process.argv.slice(3)) {
    const input = readFileSync(path, "utf8")
    const cold = performance.now()
    const run = load(bytes)
    const first = run.report(input)
    const elapsed = performance.now() - cold
    assert(first.ok && first.checks_passed > 0, path + JSON.stringify(first.diagnostics))
    const samples = []
    for (let i = 0; i < 100; i++) {
        const start = performance.now()
        const result = run.report(input + (i%2 ? "\n" : ""))
        samples.push((performance.now()-start)*1000)
        assert(result.ok && result.checks_passed === first.checks_passed)
    }
    samples.sort((a,b) => a-b)
    console.log(`${path} ${first.checks_passed} checks, first ${elapsed.toFixed(3)} ms, warm p50 ${samples[49].toFixed(2)} us, p95 ${samples[94].toFixed(2)} us`)
}

// Measure the raw column interface separately on an already compiled module.
const start = performance.now()
const module = new WebAssembly.Module(bytes)
const vm = new WebAssembly.Instance(module, { env: { lina_plugin, lina_host_call: () => -3 } }).exports
vm.__wasm_call_ctors?.()
const pc = vm.blood_alloc(12, 16) >>> 0
const frame = vm.blood_alloc(24 * rows, 16) >>> 0
assert(pc && frame)
// A Wasm instruction can grow linear memory and detach all previous
// views. Reacquire views by offset before inspecting results.
const code = () => new Uint32Array(vm.memory.buffer, pc, 3)
const data = () => new Float64Array(vm.memory.buffer, frame, rows * 3)
function run() {
    return vm.lina_execute(pc, 3, 3, frame, rows * 3)
}
code().set(program)
for (let i = 0; i < rows; i++) {
    data()[i] = i - 3.5
    data()[rows + i] = 2.25 - i * 0.5
}
const ready = performance.now()
const firstStatus = run()
const done = performance.now()
assert.equal(firstStatus, 0)
assert.equal(calls, 1)
assert.equal(lastLength, rows)
for (let i = 0; i < rows; i++) {
    const x = i - 3.5
    const y = 2.25 - i * 0.5
    assert.equal(data()[i], x)
    assert.equal(data()[rows + i], y)
    assert.equal(data()[2 * rows + i], (x + y) * x + Number(i === 0))
}
for (let i = 0; i < 1000; i++) assert.equal(run(), 0)
const warm = performance.now()
for (let i = 0; i < 10000; i++) assert.equal(run(), 0)
const mean = (performance.now() - warm) * 1000 / 10000
assert.equal(calls, 11001)

// Invalid suffix must prevent both the numeric write and the plugin.
data()[rows * 2] = 99
code().set([program[0], program[2], 0])
assert.equal(run(), -2)
assert.equal(data()[rows * 2], 99)
assert.equal(calls, 11001)
code().set([3, program[0], program[1]])
assert.equal(run(), -3)
assert.equal(data()[rows * 2], 99)
assert.equal(vm.lina_execute(pc, 3, 3, frame, 4), -1)

// Exercise odd and even tails, exact aliases, and both operand orders.
for (let n = 0; n <= 17; n++) {
    for (const tag of [1, 2, 4, 5, 6, 7, 8]) {
        for (const dst of [0, 1, 2]) {
            code()[0] = tag | (dst << 8) | (1 << 16)
            for (let i = 0; i < 3 * n; i++) data()[i] = i / 4 + 1
            data()[3 * n] = 999
            const expected = data().slice(0, 3 * n + 1)
            for (let i = 0; i < n; i++) {
                const a = data()[n + i], b = data()[i]
                expected[n * dst + i] = [0, a+b, a*b, 0, a-b, a/b, Math.min(a,b), Math.max(a,b), Number(a<b)][tag]
            }
            assert.equal(vm.lina_execute(pc, 1, 3, frame, 3 * n), 0)
            assert.deepEqual(data().subarray(0, 3 * n + 1), expected)
        }
    }
}
for (const [tag, result] of [[9,[9,9,9]], [10,[2,2,2]], [11,[4,4,4]], [12,[10,10,10]], [13,[4,2,0]], [14,[2,4,3]]]) {
    code()[0] = tag | (1 << 24)
    data().set([4,3,2,2,0,1])
    assert.equal(vm.lina_execute(pc, 1, 2, frame, 6), 0)
    assert.deepEqual(Array.from(data().slice(0,3)), result)
}
data().set([4,3,2,2,0,1.5])
assert.equal(vm.lina_execute(pc, 1, 2, frame, 6), -4)
assert.equal(data()[0], 4)
for (const [execute, ArrayType] of [[vm.lina_execute_f32, Float32Array], [vm.lina_execute_u8, Uint8Array]]) {
    for (const n of [0,1,3,4,5,15,16,17,33]) {
        const lanes = () => new ArrayType(vm.memory.buffer, frame, 3*n+1)
        for (const tag of [1,2,4,5,6,7,8,9,10,11,12,13,14]) {
            code()[0] = tag | (2 << 8) | (1 << 24)
            lanes().fill(99)
            for (let i=0; i<n; i++) {
                lanes()[i] = tag === 4 ? i+2 : i+1
                lanes()[n+i] = tag === 14 ? n-1-i : 2
            }
            const expected = lanes().slice()
            for (let i=0; i<n; i++) {
                const x = lanes()[i], sum = n*(n+1)/2
                expected[2*n+i] = [0,x+2,x*2,0,x-2,x/2,Math.min(x,2),Math.max(x,2),Number(x<2),sum,1,n,2*sum,x,n-i][tag]
            }
            assert.equal(execute(pc,1,3,frame,3*n), 0)
            assert.deepEqual(lanes(),expected, `${ArrayType.name} tag ${tag} length ${n}`)
        }
    }
}
// Exercise signed lanes() beyond 2^53, both aliases and exact checked errors.
for (const n of [0,1,2,3,16,17]) {
    const lanes = () => new BigInt64Array(vm.memory.buffer, frame, 3*n+1)
    for (const tag of [1,2,4,5,6,7,8,9,10,11,12,13,14]) {
        for (const dst of [0,1,2]) {
            code()[0] = tag | (dst << 8) | (1 << 24)
            lanes().fill(99n)
            const x = Array.from({length:n}, (_,i) => -9007199254740993n + BigInt(i))
            const y = x.map((_,i) => tag === 14 ? BigInt(n-1-i) : tag === 13 ? BigInt(i%2) : -2n)
            lanes().set(x)
            lanes().set(y,n)
            const expected = lanes().slice()
            const sum = x.reduce((a,b) => a+b,0n)
            const kept = x.filter((_,i) => y[i] !== 0n)
            for (let i=0; i<n; i++) {
                const a=x[i], b=y[i]
                expected[dst*n+i] = [0n,a+b,a*b,0n,a-b,a/(b||1n),a,b,1n,sum,x[0],x[n-1],-2n*sum,kept[i]??0n,x[n-1-i]][tag]
            }
            assert.equal(vm.lina_execute_i64(pc,1,3,frame,3*n), 0)
            assert.deepEqual(lanes(),expected,`signed tag ${tag}, destination ${dst}, length ${n}`)
        }
    }
}
const hi = (1n<<63n)-1n, lo = -hi-1n
for (const [tag,a,b] of [[1,hi,1n],[1,lo,-1n],[2,lo,-1n],[2,hi,2n],[4,lo,1n],[5,lo,-1n],[5,2n,0n],[9,hi,0n],[12,hi,2n],[14,1n,-1n]]) {
    const lanes = () => new BigInt64Array(vm.memory.buffer,frame,6)
    lanes().set([1n,1n,a,1n,1n,b])
    const before = lanes().slice()
    code()[0] = tag | (1<<24)
    assert.equal(vm.lina_execute_i64(pc,1,2,frame,6),-4)
    assert.deepEqual(lanes(),before)
}
const bytesView = () => new Uint8Array(vm.memory.buffer, frame, 51)
for (const tag of [1,2,4,5]) {
    code()[0] = tag | (2 << 8) | (1 << 24)
    bytesView().fill(2)
    bytesView()[16] = tag === 4 ? 1 : 255
    if (tag === 5) bytesView()[33] = 0
    assert.equal(vm.lina_execute_u8(pc,1,3,frame,51), -4)
    assert(bytesView().slice(34).every(x => x === 2))
}
vm.blood_free(frame, 24 * rows)
vm.blood_free(pc, 12)
console.log(`column setup ${(done - start).toFixed(3)} ms, first ${((done - ready) * 1000).toFixed(3)} us, warm ${mean.toFixed(3)} us`)

// Exercise Wave 3 exports: manifest JSON, in-memory live ejection, scalar-to-Wasm32
// emission + WebAssembly.instantiate execution, and resumable VmSession yield/rollback.
{
    const wave3 = load(bytes, plugin, 1 << 20, (_ctx, modId, fnId, _req, _bulk, resp, setLen) => {
        if (modId === 77 && fnId === 1) { setLen(0); return 2 }
        if (modId === 77 && fnId === 2) {
            resp[0] = 0x02
            new DataView(resp.buffer, resp.byteOffset, resp.byteLength).setBigInt64(1, 50n, true)
            setLen(9)
            return 0
        }
        return -3
    })
    const man = wave3.manifest("use game;\n/// fire\nfn shoot() @on(fire) {}\nfn live_score() -> int { 1 }\n")
    assert.deepEqual(man.uses, ["game"])
    assert.deepEqual(man.own_live, ["live_score"])
    assert.equal(man.marks[0].name, "shoot")

    const liveTs = wave3.ejectLive("host/web/memex/demo.lina", "fn read_n() -> int @ts(import, \"./n\") { 0 }\nfn inc() -> int { read_n() + 1 }\n")
    assert(liveTs.includes(".bindings()") && liveTs.includes("export function inc()"))

    const jitBytes = wave3.scalarWasm(`
        fn half(x: float) -> float { (x * 0.5).round() }
        fn sum_to(n: float) -> int {
            let k = n.to_int()
            let acc = 0
            for i in 1..=k { acc += i }
            acc
        }
        fn __jit_raster_pass(cols: float, rows: float, step: float, before: float, r: float) -> [int] {
            let out: [int] = []
            let c = cols.to_int()
            let rw = rows.to_int()
            let st = step.to_int()
            let bf = before.to_int()
            let j = 0
            while j < rw {
                let i = 0
                while i < c {
                    if !(bf != 0 && j % bf == 0 && i % bf == 0) {
                        let u = ((2.0 * (i.to_float() + 0.5)) / cols) - 1.0
                        let v = ((2.0 * (j.to_float() + 0.5)) / rows) - 1.0
                        out.add(if (u * u + v * v).sqrt() <= r { 255 } else { 0 })
                    }
                    i += st
                }
                j += st
            }
            out
        }
    `)
    const { instance: jit } = await WebAssembly.instantiate(jitBytes, {})
    assert.equal(jit.exports.half(7.0), 4.0)
    assert.equal(jit.exports.sum_to(10.0), 55n)
    const arrPtr = Number(jit.exports.__jit_raster_pass(4.0, 4.0, 1.0, 0.0, 0.8))
    const dv = new DataView(jit.exports.memory.buffer)
    assert.equal(dv.getUint32(arrPtr, true), 1)
    assert.equal(dv.getUint32(arrPtr + 8, true), 16)

    const enc = new TextEncoder()
    const wx = wave3.exports
    const sBytes = enc.encode("fn pause() -> () @host(77, 1) { () }\nfn bonus() -> int @host(77, 2) { 0 }\nlet total = 5\npause()\ntotal += bonus()\n")
    const sPtr = wx.blood_alloc(sBytes.length, 16) >>> 0
    const oPtr = wx.blood_alloc(4096, 16) >>> 0
    new Uint8Array(wx.memory.buffer, sPtr, sBytes.length).set(sBytes)
    const vmId = wx.lina_vm_compile(sPtr, sBytes.length, 1, oPtr, 4096)
    assert(vmId !== 0n)
    assert.equal(wx.lina_vm_resume(vmId, 1n, 0, oPtr, 4096), 1)
    const snap = wx.lina_vm_snapshot(vmId)
    assert.equal(wx.lina_vm_resume(vmId, 1n, 0, oPtr, 4096), 0)
    const gBytes = enc.encode("total")
    const gPtr = wx.blood_alloc(gBytes.length, 16) >>> 0
    new Uint8Array(wx.memory.buffer, gPtr, gBytes.length).set(gBytes)
    assert.equal(wx.lina_vm_inspect(vmId, 3, gPtr, gBytes.length, oPtr, 4096), 9)
    assert.equal(new DataView(wx.memory.buffer).getBigInt64(oPtr + 1, true), 55n)
    assert.equal(wx.lina_vm_restore(vmId, snap), 0)
    assert.equal(wx.lina_vm_inspect(vmId, 3, gPtr, gBytes.length, oPtr, 4096), 9)
    assert.equal(new DataView(wx.memory.buffer).getBigInt64(oPtr + 1, true), 5n)
    wx.lina_vm_snap_drop(snap)
    wx.lina_vm_free(vmId)
    wx.blood_free(gPtr, gBytes.length)
    wx.blood_free(oPtr, 4096)
    wx.blood_free(sPtr, sBytes.length)
}
