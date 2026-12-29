# Lina′ source and column VM

## Run

From the repository root with Blood 0.0.26, Clang and wasm-ld on PATH,
use a fresh build directory outside the checkout. Node runs the Wasm
integration tests. Any static HTTP server can serve the page.

```sh
out=$(mktemp -d)
blood run lina.vm.build.main -- "$out"
"$out/lina-vm" lina/vm/counter.lina
"$out/lina-vm" --bench lina/vm/counter.lina
node lina/vm/web.mjs "$out/page/vm.wasm"
http-server "$out/page" -a 127.0.0.1 -p 8080
```

Open http://127.0.0.1:8080/ and change `advance(start, 5)` to
`advance(start, 6)`. The first check fails. Change its expected value
to 8 and all six checks pass. Switching examples retains edits in the tab.

The builder elaborates `vm.lina` once via `lina.syntax`, `lina.check` and
`lina.elab`. It stages two Blood workspaces so the native plugin and Wasm
linker flags stay separate. It runs the VM checks, builds the CLI and emits
`wasm32-unknown-unknown --emit cdylib` with default SIMD128. No generated
files go into the checkout. To exercise the C embedding separately, run

```sh
(cd "$out/native" && blood build vm --emit staticlib --emit-header vm.h -o vm.a)
clang -O2 -I"$out/native" lina/vm/native.c "$out/native/vm.a" -o "$out/columns"
"$out/columns"
```

## Execution

Both targets parse and check the entire source on each run. `lower.blood`
uses the checker's resolved slots, coercions, unit scales, definition spans
and world analysis. It inlines direct calls into a register tape with
patched branches and return continuations. Each check sees the final
top-level state with mutations from other checks rolled back. Compile-time
refusals precede all host calls.

`vm.lina` runs the tape. Integers and boolean flags use i64 registers.
Floats and supported quantities use f64 registers. Records and fixed-size
lists occupy consecutive registers. Bindings and ordinary arguments get
value copies. Checked `inout` bindings and fields share the caller's registers.
The VM supports numeric print, scalar checks, `if`, `while`, single-binder
range and list loops, list indexing, updates and simple list collects.
A pure `for x in xs collect x * x` or `x + x` on a float list becomes a
packed column instruction. Other scalar list collects run an indexed loop.

This subset excludes recursion, generic calls, methods on user types,
nested aggregates, strings, optionals, growing lists, filtered and range
collects, and general UI or system calls. Unsupported reached syntax is
refused during lowering. Execution has a million-step fuel limit, 65,536
registers and 64 nested calls. Use trusted examples. These limits do not
bound frontend work or sandbox plugins.

## ABI and host boundary

`lina_source(utf8, byte_count, output, capacity)` returns the signed UTF-8
result length, negative for diagnostics and zero for invalid UTF-8 or
insufficient space. The browser retains its module and output buffer.
There is no cached source, AST or bytecode between runs.

`lina_execute(code, word_count, columns, data, cell_count)` borrows disjoint
u32 and f64 arrays. Code is immutable. Supply 1–256 initialized columns of
equal length. Element (c, r) is at `c * rows + r`. One little-endian u32
per instruction, with bytes in the order below.

| Opcode | Destination | A | B | Effect |
| --- | --- | --- | --- | --- |
| 1 | d | x | y | d = x + y |
| 2 | d | x | y | d = x × y |
| 3 | d | plugin | method | call once with mutable column d |

Lina′ validates the whole stream before writes. Source-level column ops
take a fresh copy of the input, operate in place and write back to new
registers. The raw ABI allows exact aliases. `bridge.blood` loads both
operands before storing an f64x2 result and handles a scalar tail. Return
0 on success, −1 on shape errors, −2 on bad code and −3 on host failure
without rollback. Native embedders check `blood_last_trap_code()` immediately.

The sole import is `lina_plugin(u32 id, u32 method, double *column, size_t rows)
-> i32`, supplied by the native linker or Wasm `env`. The VM recognizes
`@plugin(id, method)` on a checked `([float]) -> [float]` function. The
ordinary AOT build runs its reference body. The VM calls the host instead.
Both demo hosts implement (7, 255) by incrementing the first cell and
deny other calls. Hosts own capability checks and external resources.
Do not retain pointers or reenter with overlapping buffers.

## Latency receipt

Apple M3 Max, macOS arm64, Blood 0.0.26, frontend at `830bfed5b`.
`counter.lina` prints 7 and 56.0 and passes six checks. Each VM measurement
includes parsing, checking, lowering, execution and formatting. Warm samples
average the next 100 evaluations of the same text. Medians across 21 fresh
processes, or seven for headless Chrome.

| Source runner | First result | Warm evaluation |
| --- | ---: | ---: |
| Native, text in memory | 0.191 ms | 34 µs |
| Chrome 159, resident module bytes | 11.6 ms | 129 µs |
| Node 26.12.1, resident module bytes | 14.807 ms | 176 µs |

Wasm cold includes compilation and instantiation, excluding fetch, browser
launch and paint. The 1,456,484-byte module includes the frontend. Both
`wasm2wat` and `llvm-objdump` show two-lane floating add and multiply.

Node `execFileSync` through CLI exit measured 3.042 ms median for the VM
including file I/O. The existing `lina build` path through `blood build`
plus launching the result took 763.7 ms on the first run in a fresh
`LINA_OUT`, then 14.795 ms median across seven unchanged rebuilds. Launching
the already-built binary alone took 2.201 ms median. The AOT executable
prints the same numbers and runs its checks separately via `lina test`.

## Frontend feedback

`inout` and `array::new_filled` now handle column writeback and register
allocation in Lina′. An `inout [float]` still emits `mut Vec<f64>`, so raw
host slices require Blood. `[u8]`, `simd<float, 2>` and `extern service`
still fail the probes. `@export("run") fn run() {}` checks but emits an
ordinary function. A direct checked module interface, borrowed buffers,
SIMD operations and non-UI import/export support would let more of the
binding and lowering move to Lina′. The checker exposes loop bindings via
use-site definition spans. Direct binder slots would remove a scan per loop.
