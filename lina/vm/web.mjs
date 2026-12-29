// Headless Wasm host. The timer starts with module bytes already in memory.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const bytes = readFileSync(process.argv[2])
const rows = 1025
const program = [16777729, 131586, 4278649347] // sample() in vm.lina
let calls = 0
let lastLength
function lina_plugin(id, method, ptr, n) {
    calls++
    lastLength = n
    if (id !== 7 || method !== 255) return 1
    if (n) new Float64Array(vm.memory.buffer, ptr >>> 0, n)[0]++
    return 0
}

const start = performance.now()
const module = new WebAssembly.Module(bytes)
const vm = new WebAssembly.Instance(module, { env: { lina_plugin } }).exports
vm.__wasm_call_ctors?.()
const pc = vm.blood_alloc(12, 16) >>> 0
const frame = vm.blood_alloc(24 * rows, 16) >>> 0
assert(pc && frame)
const code = new Uint32Array(vm.memory.buffer, pc, 3)
const data = new Float64Array(vm.memory.buffer, frame, rows * 3)
function run() {
    return vm.lina_execute(pc, 3, 3, frame, rows * 3)
}
code.set(program)
for (let i = 0; i < rows; i++) {
    data[i] = i - 3.5
    data[rows + i] = 2.25 - i * 0.5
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
    assert.equal(data[i], x)
    assert.equal(data[rows + i], y)
    assert.equal(data[2 * rows + i], (x + y) * x + Number(i === 0))
}
for (let i = 0; i < 1000; i++) assert.equal(run(), 0)
const warm = performance.now()
for (let i = 0; i < 10000; i++) assert.equal(run(), 0)
const mean = (performance.now() - warm) * 1000 / 10000
assert.equal(calls, 11001)

// Invalid suffix must prevent both the numeric write and the plugin.
data[rows * 2] = 99
code.set([program[0], program[2], 0])
assert.equal(run(), -2)
assert.equal(data[rows * 2], 99)
assert.equal(calls, 11001)
code.set([3, program[0], program[1]])
assert.equal(run(), -3)
assert.equal(data[rows * 2], 99)
assert.equal(vm.lina_execute(pc, 3, 3, frame, 4), -1)

// Exercise odd and even tails, exact aliases, and both operand orders.
for (let n = 0; n <= 17; n++) {
    for (const tag of [1, 2]) {
        for (const dst of [0, 1, 2]) {
            code[0] = tag | (dst << 8) | (1 << 16)
            for (let i = 0; i < 3 * n; i++) data[i] = i / 4 - 2
            data[3 * n] = 999
            const expected = data.slice(0, 3 * n + 1)
            for (let i = 0; i < n; i++) {
                const a = data[n + i], b = data[i]
                expected[n * dst + i] = tag === 1 ? a + b : a * b
            }
            assert.equal(vm.lina_execute(pc, 1, 3, frame, 3 * n), 0)
            assert.deepEqual(data.subarray(0, 3 * n + 1), expected)
        }
    }
}
vm.blood_free(frame, 24 * rows)
vm.blood_free(pc, 12)
console.log(`wasm cold ${(done - start).toFixed(3)} ms, first ${((done - ready) * 1000).toFixed(3)} us, warm ${mean.toFixed(3)} us`)
