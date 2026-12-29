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

Both targets parse and check the entire input on each edit. The browser
retains its Wasm instance and output buffer. The compiler uses the checker's
resolved names, loop slots, coercions, unit scales and world analysis.
`lower.blood` queues each reachable function or closure once. A call names
an entry and passes consecutive arguments followed by captures. Registers
below the global count are absolute. Other registers are relative to the
current frame. Returns copy back only the parameters marked `inout`.
Explicit method implementations on concrete structs can dispatch through
a pact bound.

`vm.lina` owns execution. A register carries a scalar or a handle into
the evaluation's row arena. Copies share rows, and writes allocate new
rows along the modified path. This preserves nested value semantics and
iteration snapshots. Rows live until evaluation ends. Repeated appends
can use quadratic space. The limits of 256 active calls, 65,536 registers,
65,536 rows and a million instructions do not bound total allocation or
frontend work. Use trusted inputs.

Top-level checks observe the final world. Failed predicates are recorded
without stopping execution. Index and checked arithmetic faults in a
top-level check resume at its world restore. The CLI reports the first
failed location. Other runtime faults can still stop a run.

The native runner accepts a directory of Lina spec files. Use the same
directory with both commands to compare agreement with the spec.

```sh
"$out/lina-vm" --conformance "$spec"
LINA_HOME="$PWD/lina" blood run lina.tools.conformance.main -- "$spec"
```

The VM uses `lina.tools.conformance.parse_cases` and reports every case it
cannot satisfy, including undecidable ones. The original six-file corpus
gave 110/126 agreements in both runners. Thirteen cases need the
`std::vm::run_source` source API or runner helpers, two expect different
`absolve` semantics, and one expects runtime rejection of a mutation that
the checker rejects. Matching counts do not establish identical diagnostics
or full language parity. Unsupported forms include general higher-order
builtins, some patterns, generic and default pact methods, and most
fixed-width operations in interpreted source.

## ABI and host boundary

`lina_source(utf8, byte_count, output, capacity)` returns the signed UTF-8
result length, negative for diagnostics and zero for invalid UTF-8 or
insufficient space. The exported column functions are
`lina_execute` (f64), `lina_execute_f32` and `lina_execute_u8`. Each takes
`(code, word_count, columns, data, cell_count)` with disjoint borrowed arrays.
Supply 1–256 initialized columns of equal length. Element (c, r) is at
`c * rows + r`. A little-endian u32 holds opcode, destination, A and B
in increasing byte order.

| Opcode | Operation |
| --- | --- |
| 1, 2 | Add, multiply |
| 3 | Invoke plugin A, method B on the destination (f64 only) |
| 4–7 | Subtract, divide, minimum, maximum |
| 8 | Less than, producing 0 or 1 |
| 9–12 | Sum, minimum, maximum of A or dot product of A and B, broadcast to every row |
| 13 | Keep A where B is nonzero, compact in order and zero-fill |
| 14 | Gather from A at integral indices in B |

Every operand except plugin identifiers must index a column, including B
for unary reductions. Exact column aliases work. All instructions are
validated before execution. Status 0 means success, −1 invalid shape,
−2 invalid program, −3 host refusal, and −4 invalid gather index, byte
arithmetic overflow or byte division by zero. Data-dependent errors leave
prior instructions committed. Native callers also check
`blood_last_trap_code()`.

Numeric kernels use f64x2, f32x4 and u8x16, with scalar tails. Narrow
selection and reduction operations widen into f64 scratch columns and
convert back, retaining low bits for byte reductions. Comparison, selection,
gather and byte division use scalar lane operations. The checker lacks
signed i64x2. Float collects with two reads of the binder or a binder and
literal broadcast lower to add, subtract, multiply or divide instructions.
More complex bodies, filters and ranges use register loops.

The sole Wasm import and native host symbol is
`lina_plugin(u64 handle, u32 method, const u8 *request, size_t bytes,
double *column, size_t rows) -> i32`. The host owns handles and capability
checks. Do not retain pointers or reenter with overlapping buffers. The VM
accepts this exact extern signature with a whole mutable list or field.
The native and JS demo hosts allow (7, 255) with an empty request to
increment the first cell and (1, 1) with an empty column to deliver a UTF-8
view outline. Unknown operations return a nonzero status. Wasm i64 handles
arrive in JavaScript as BigInt.

## Live view proof

Select `ui-counter` and edit the starting name. The frame panel receives
the updated heading and control labels from `ui::Face.view`. The counter,
timer and CRUD examples run their existing click, input, drag and toggle
checks using VM closures. The host receives text, with no executable
callbacks. The demo has no native widget renderer or continuous tick driver.

`web.mjs` measures first source execution from resident Wasm bytes and
100 warm runs. For the UI examples it alternates source edits and records
the time to the host's decoded frame separately from full evaluation
including checks. Measurements exclude fetch, DOM layout and paint. A
new instance in the same process may reuse engine compilation work.
