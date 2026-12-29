// Shared browser and Node embedding. The module owns parsing through execution.
export function load(bytes, dispatch) {
    const module = new WebAssembly.Module(bytes)
    function lina_plugin(id, method, request, size, ptr, rows) {
        const data = new Float64Array(vm.memory.buffer, ptr >>> 0, rows)
        return dispatch(BigInt.asUintN(64, id), method >>> 0, data, new Uint8Array(vm.memory.buffer, request >>> 0, size))
    }
    const vm = new WebAssembly.Instance(module, { env: { lina_plugin } }).exports
    vm.__wasm_call_ctors?.()
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()
    const capacity = 8192
    const out = vm.blood_alloc(capacity, 16) >>> 0
    if (!out) throw Error("Output allocation failed")
    return function run(source) {
        const text = encoder.encode(source)
        const size = Math.max(1, text.length)
        const ptr = vm.blood_alloc(size, 16) >>> 0
        if (!ptr) throw Error("Input allocation failed")
        try {
            new Uint8Array(vm.memory.buffer, ptr, text.length).set(text)
            const n = vm.lina_source(ptr, text.length, out, capacity)
            if (n === 0) throw Error("Invalid text or insufficient output space")
            const message = decoder.decode(new Uint8Array(vm.memory.buffer, out, Math.abs(n)))
            return { ok: n > 0, message }
        } finally {
            vm.blood_free(ptr, size)
        }
    }
}

export function plugin(id, method, data, request) {
    if (id === 1n && method === 1 && !data.length) return 0
    if (request.length || id !== 7n || method !== 255) return 1
    if (data.length) data[0]++
    return 0
}
