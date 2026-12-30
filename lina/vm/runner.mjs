// Shared browser and Node embedding. The module owns parsing through execution.
export function load(bytes, dispatch = () => 1, capacity = 1 << 20, hostCall = () => -3) {
    const module = new WebAssembly.Module(bytes)
    let active = false
    function lina_plugin(id, method, request, size, ptr, rows) {
        const data = new Float64Array(vm.memory.buffer, ptr >>> 0, rows)
        const result = dispatch(BigInt.asUintN(64, id), method >>> 0, data, new Uint8Array(vm.memory.buffer, request >>> 0, size))
        return Number.isInteger(result) && result === (result | 0) ? result : 1
    }
    function lina_host_call(ctx, modId, fnId, reqPtr, reqLen, bulkPtr, bulkLen, respPtr, respCap, respLenPtr) {
        const mem = vm.memory.buffer
        const req = reqPtr && reqLen ? new Uint8Array(mem, reqPtr >>> 0, reqLen >>> 0) : new Uint8Array(0)
        const bulk = bulkPtr && bulkLen ? new Uint8Array(mem, bulkPtr >>> 0, bulkLen >>> 0) : new Uint8Array(0)
        const resp = new Uint8Array(mem, respPtr >>> 0, respCap >>> 0)
        const view = new DataView(mem)
        view.setUint32(respLenPtr >>> 0, 0, true)
        const res = hostCall(BigInt.asUintN(64, ctx), modId & 0xFFFF, fnId & 0xFFFF, req, bulk, resp, len => {
            view.setUint32(respLenPtr >>> 0, len >>> 0, true)
        })
        return Number.isInteger(res) && res === (res | 0) ? res : -3
    }
    const vm = new WebAssembly.Instance(module, { env: { lina_plugin, lina_host_call } }).exports
    vm.__wasm_call_ctors?.()
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()
    const out = vm.blood_alloc(capacity, 16) >>> 0
    if (!out) throw Error("Output allocation failed")
    // The instruction budget of a run whose caller names none: the VM's own standard count.
    const standard = vm.lina_standard_budget()
    function allocBytes(data) {
        const size = Math.max(1, data.length)
        const ptr = vm.blood_alloc(size, 16) >>> 0
        if (!ptr) throw Error("Input allocation failed")
        if (data.length) new Uint8Array(vm.memory.buffer, ptr, data.length).set(data)
        return { ptr, len: data.length, size }
    }
    function invoke(source, mode, budget = standard) {
        if (active) throw Error("A plugin cannot reenter its VM")
        const ops = BigInt.asUintN(64, BigInt(budget))
        const buf = allocBytes(encoder.encode(source))
        active = true
        try {
            const seed = mode !== "check" && vm.lina_run_with_seed
                ? globalThis.crypto?.getRandomValues(new BigInt64Array(1))[0]
                : undefined
            const n = seed !== undefined
                ? vm.lina_run_with_seed(buf.ptr, buf.len, Number(mode !== "text"), seed, ops, out, capacity)
                : mode === "text"
                ? vm.lina_source(buf.ptr, buf.len, ops, out, capacity)
                : vm.lina_report(buf.ptr, buf.len, Number(mode === "check"), ops, out, capacity)
            if (n === 0) throw Error("Invalid text or insufficient output space")
            const message = decoder.decode(new Uint8Array(vm.memory.buffer, out, Math.abs(n)))
            if (mode === "text") return { ok: n > 0, message }
            const records = message.trimEnd().split("\n").map(line => JSON.parse(line))
            const summary = records.pop()
            return { ...summary, events: records }
        } finally {
            active = false
            vm.blood_free(buf.ptr, buf.size)
        }
    }
    // `budget` is the most instructions the run may take, as a number or a bigint.
    const run = (source, budget) => invoke(source, "text", budget)
    run.check = source => invoke(source, "check")
    run.report = (source, budget) => invoke(source, "run", budget)
    run.standardBudget = standard
    run.exports = vm
    run.manifest = source => {
        const buf = allocBytes(encoder.encode(source))
        try {
            const n = vm.lina_manifest_json(buf.ptr, buf.len, out, capacity)
            if (n === 0) throw Error("Invalid text or insufficient output space")
            const text = decoder.decode(new Uint8Array(vm.memory.buffer, out, Math.abs(n)))
            if (n < 0) throw Error(text)
            return JSON.parse(text)
        } finally {
            vm.blood_free(buf.ptr, buf.size)
        }
    }
    run.ejectLive = (path, source, globals = "") => {
        const p = allocBytes(encoder.encode(path))
        const s = allocBytes(encoder.encode(source))
        const g = allocBytes(encoder.encode(globals))
        try {
            const n = vm.lina_eject_live(p.ptr, p.len, s.ptr, s.len, g.ptr, g.len, out, capacity)
            if (n === 0) throw Error("Invalid text or insufficient output space")
            const text = decoder.decode(new Uint8Array(vm.memory.buffer, out, Math.abs(n)))
            if (n < 0) throw Error(text)
            return text
        } finally {
            vm.blood_free(g.ptr, g.size)
            vm.blood_free(s.ptr, s.size)
            vm.blood_free(p.ptr, p.size)
        }
    }
    run.scalarWasm = source => {
        const s = allocBytes(encoder.encode(source))
        try {
            const n = vm.lina_scalar_wasm(s.ptr, s.len, out, capacity)
            if (n === 0) throw Error("Invalid text or insufficient output space")
            if (n < 0) throw Error(decoder.decode(new Uint8Array(vm.memory.buffer, out, -n)))
            return new Uint8Array(vm.memory.buffer.slice(out, out + n))
        } finally {
            vm.blood_free(s.ptr, s.size)
        }
    }
    return run
}

// Browser entry point for callers that don't already have a byte loader.
export async function openRunner(dispatch, url = new URL("./vm.wasm", import.meta.url), hostCall) {
    const response = await fetch(url)
    if (!response.ok) throw Error(`Cannot load VM (${response.status})`)
    return load(await response.arrayBuffer(), dispatch, 1 << 20, hostCall)
}

export function plugin(id, method, data, request) {
    if (id === 1n && method === 1 && !data.length) return 0
    if (request.length || id !== 7n || method !== 255) return 1
    if (data.length) data[0]++
    return 0
}
