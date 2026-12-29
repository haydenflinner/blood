// Shared browser and Node embedding. The module owns parsing through execution.
export function load(bytes, dispatch = () => 1, capacity = 1 << 20) {
    const module = new WebAssembly.Module(bytes)
    let active = false
    function lina_plugin(id, method, request, size, ptr, rows) {
        const data = new Float64Array(vm.memory.buffer, ptr >>> 0, rows)
        const result = dispatch(BigInt.asUintN(64, id), method >>> 0, data, new Uint8Array(vm.memory.buffer, request >>> 0, size))
        return Number.isInteger(result) && result === (result | 0) ? result : 1
    }
    const vm = new WebAssembly.Instance(module, { env: { lina_plugin } }).exports
    vm.__wasm_call_ctors?.()
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()
    const out = vm.blood_alloc(capacity, 16) >>> 0
    if (!out) throw Error("Output allocation failed")
    function invoke(source, mode) {
        if (active) throw Error("A plugin cannot reenter its VM")
        const text = encoder.encode(source)
        const size = Math.max(1, text.length)
        const ptr = vm.blood_alloc(size, 16) >>> 0
        if (!ptr) throw Error("Input allocation failed")
        active = true
        try {
            new Uint8Array(vm.memory.buffer, ptr, text.length).set(text)
            const n = mode === "text"
                ? vm.lina_source(ptr, text.length, out, capacity)
                : vm.lina_report(ptr, text.length, Number(mode === "check"), out, capacity)
            if (n === 0) throw Error("Invalid text or insufficient output space")
            const message = decoder.decode(new Uint8Array(vm.memory.buffer, out, Math.abs(n)))
            if (mode === "text") return { ok: n > 0, message }
            const records = message.trimEnd().split("\n").map(line => JSON.parse(line))
            const summary = records.pop()
            return { ...summary, events: records }
        } finally {
            active = false
            vm.blood_free(ptr, size)
        }
    }
    const run = source => invoke(source, "text")
    run.check = source => invoke(source, "check")
    run.report = source => invoke(source, "run")
    return run
}

// Browser entry point for callers that don't already have a byte loader.
export async function openRunner(dispatch, url = new URL("./vm.wasm", import.meta.url)) {
    const response = await fetch(url)
    if (!response.ok) throw Error(`Cannot load VM (${response.status})`)
    return load(await response.arrayBuffer(), dispatch)
}

export function plugin(id, method, data, request) {
    if (id === 1n && method === 1 && !data.length) return 0
    if (request.length || id !== 7n || method !== 255) return 1
    if (data.length) data[0]++
    return 0
}
