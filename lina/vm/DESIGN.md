# Lina′ column VM

`vm.lina` assembles typed instructions, checks a complete bytecode stream and
executes it over caller-owned columns. This slice starts at the instruction
API. A future Lina′ frontend pass can lower checked expressions to that API.
The VM has no source parser, heap objects, persistent state or built-in I/O.

## Wire format and execution

One little-endian u32 per instruction, bytes in order below. Length is the
instruction count. Empty programs succeed. All columns are initialized by
the host. A destination can equal either source.

| Opcode | Destination | A | B | Effect |
| --- | --- | --- | --- | --- |
| 1 | d | x | y | d = x + y |
| 2 | d | x | y | d = x × y |
| 3 | d | plugin | method | call once with mutable column d |

`lina_execute(code, word_count, columns, data, cell_count)` takes disjoint
u32 and f64 arrays. Allow 1–256 columns of equal length, including empty
columns. Element (c, r) is at `c * rows + r`. The Lina′ interpreter issues
one request per pair and one scalar request for an odd tail. The Blood
binding uses `std.simd.f64x2` unaligned loads and stores. The generic
callback borrows the original word slice. Neither pass materializes a list.

Return 0 on success, −1 for frame shape, −2 for invalid opcode or column
before any effects, −3 on host failure (stop without rollback). Keep code
immutable throughout. On native, check `blood_last_trap_code()` immediately
as an ABI trap can also return zero.

## Plugin boundary

The sole extern service imports `lina_plugin(u32 id, u32 method, double *column,
size_t rows) -> i32` from the native linker or Wasm `env`. Zero means success.
Hosts own the registry, capability checks, handles and resources. Reject
unknown calls. Lend only the named column for the synchronous call, never
retain its pointer or reenter with overlapping buffers. Plugins are trusted.
The fixtures implement (7, 255) by incrementing the first cell. No engines
are linked. Arbitrary binary payloads and async completion remain open.

## Build and verify

Run in a subshell at the repository root with Blood 0.0.26, Clang, wasm-ld,
WABT, llvm-objdump and Node. The last native instruction check targets ARM64.
`lina test` stages the unmodified elaboration and runtime in a fresh workspace.
Use the Wasm linker flag only after native tests and archive creation.

```sh
(
set -eu
src="$PWD/lina/vm"
out=$(mktemp -d)
blood build lina.cli.main -o "$out/lina"
export LINA_OUT="$out/ws"
"$out/lina" test "$src/vm.lina"
echo "$LINA_OUT"
cd "$LINA_OUT"
cp "$src/bridge.blood" gen/vm/
for link in '' 'common: Link { ld_flags: ["--allow-undefined"] }'; do
    printf 'Package { name: "vm", src: ".", deps: [Dep { name: "lina.rt" }], ffi: Ffi { symbols: ["lina_execute", "lina_plugin"], %s } }\n' "$link" > gen/vm/package.blood
    if [ -z "$link" ]; then
        blood check gen/vm
        blood lint gen/vm
        blood test gen/vm
        blood build vm --emit staticlib --emit-header vm.h -o vm.a
    else
        blood build vm --target wasm32-unknown-unknown --emit cdylib -o vm.wasm
    fi
done
clang -O2 -Wall -Wextra -Werror -I. "$src/native.c" vm.a -o native
./native
node "$src/web.mjs" vm.wasm
wasm2wat vm.wasm | grep -E 'import |f64x2\.(add|mul)'
llvm-objdump -d vm.a | grep -E 'f(add|mul)\.2d'
wc -c native vm.wasm
)
```

## Measurements and frontend gaps

Apple M3 Max, macOS arm64, Node 26.12.1, release builds, 4,451-byte Wasm.
Medians across 21 fresh processes for `sample()` on 1,025 rows (add, in-place
multiply and one plugin call). Each warm sample averages 10,000 executions
including validation and status checks after 1,000 warmups.

| Host | Cold | First call only | Warm call |
| --- | ---: | ---: | ---: |
| Native | 2.611 ms | 3 µs | 2.113 µs |
| Wasm | 0.532 ms | 104 µs | 2.667 µs |

Native cold times Node `execFileSync` of `./native --once` through result
verification and exit. Wasm cold starts with resident bytes and includes
compile, instantiate, allocation, initialization and first call. These
exclude source compilation and browser rendering. Native process startup
still exceeds 1 ms.

At `751137d77`, `inout` is explicitly refused, `[u8]` has unknown element type,
`simd<float, 2>` fails parsing, and `extern service` fails parsing.
`@export("run") fn run() {}` checks but emits a plain function. Lina′ needs
borrowed numeric slices, SIMD intrinsics and non-UI import/export support.
Until then `bridge.blood` supplies these operations, and `emit` represents
unsigned words in Lina′ ints. Both hosts use the exact words checked by
`sample()`.
