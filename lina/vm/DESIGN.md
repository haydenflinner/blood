# Lina′ source and column VM

## Run

From the repository root with Blood 0.0.27, Clang and wasm-ld on PATH,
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

The builder also writes the embeddable library `liblina_vm.a` and its
header `lina_vm.h` for this machine. Name target triples after the
output folder to get the library for other machines too, one folder
each (`$out/x86_64-unknown-linux-gnu/liblina_vm.a`); the header is the
same for every target, and each folder holds a copy of it:

```sh
blood run lina.vm.build.main -- "$out" x86_64-unknown-linux-gnu aarch64-unknown-linux-gnu
```

To build just the Android embedding artifacts, use Blood with Android static-library support
and install an Android NDK with API 28 libraries. Blood discovers it through
`ANDROID_NDK_HOME` or an installed Android SDK.

```sh
tools=$(mktemp -d)
blood build --dev blood.drive.main -o "$tools/blood"
"$tools/blood" build --std-store "$tools/std-store"
PATH="$tools:$PATH" blood run lina.vm.build.main -- --android-ndk "$out"
```

Use `$out/aarch64-linux-android` for `arm64-v8a` and `$out/x86_64-linux-android` for
`x86_64`. Each contains a Bionic PIC `liblina_vm.a` and its `lina_vm.h`. Pass
`-Wl,-z,max-page-size=16384` when linking the final Android shared library.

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

## Using the runner in a host

The build also produces a relocatable `$out/runner/` with `lina`,
`lina-vm`, `tsgen`, the `std/` kits, `vm.wasm`, `runner.mjs` and this guide.
The folder is a whole Lina home: it also holds `rt/`, `sys/`, `sysx/`,
`explore/`, `ui/` and the `pkg/` folders that native builds need, so a
copy of it runs `lina` with no `LINA_HOME` and no Blood checkout. Copy the
folder as it is to ship it; do not pick files out of it.
The web generator is also available at `$out/tsgen`.
`lina run` builds a native program with Blood and reuses that build
until its inputs change. `run --aot` selects the same engine explicitly.
Use `run --vm` for instant execution without a build or `run --json`
for VM output and check reports. A VM refusal never retries the program
under another engine. The runner looks for `std/` beside `lina-vm` first,
then in `$LINA_HOME/std/`. For native builds `lina` uses the home beside
itself; `LINA_HOME` points it at another Lina source directory containing
`rt/`, `sys/`, `sysx/` and `std/`.
Keep the two web files together. In a browser the runner can load its own
module, or the host can pass its existing Wasm loader's bytes to `load`.

```js
import { openRunner } from "./runner.mjs"
const run = await openRunner((handle, method, column, request) => {
    if (handle !== 1n || method !== 1 || column.length !== 0) return 1
    frame.textContent = new TextDecoder().decode(request)
    return 0
})
const checked = run.check(source)
if (checked.ok) console.log(run.report(source))
```

`run.check` parses, type-checks and lowers without invoking plugins.
`run.report` returns the summary with an `events` array for prints and
checks. `run(source)` returns the short `{ ok, message }` display result.
`load(bytes, dispatch, capacity)` defaults to denied capabilities and
1 MiB of result space. A result that does not fit throws without replay.
Keep one instance per execution thread. A synchronous dispatch cannot
reenter the instance.

DSA's `tools/lina` accepts a per-command override. Point it at the absolute
runner path for scripts. These commands leave the default
compiler untouched.

```sh
exe="$out/runner/lina-vm"
cd "$DSA"
LINA_BIN="$exe" tools/lina check --json host/web/memex/journalrules.lina
LINA_BIN="$exe" tools/lina run --json host/web/memex/journalrules.lina
"$exe" run -e 'use std::sys; print(sys::arg(1) ?? "missing");' -- hello
printf 'check 1 == 1\n' | "$exe" run --json -
```

`run` preserves program stdout and routes `sys::eprint` to stderr. The Wasm
VM does the same, also through `std::sys`: the text comes back in the
result's `stderr`. A `std::sys` function that needs a system, such as
`std::sys::pid`, is refused there when the program is compiled.
The bare file mode also prints a check count. JSON mode emits a line
for each print or check and a final result. Printed scalar values carry
JSON types. Other values keep their display text. VM diagnostic codes,
operation counts and spans can differ from Rust Lina. A failed check,
compile refusal, fault, nonzero exit or clipped CLI output fails the run.
Every evaluation has an instruction budget, which also covers its child
evaluations. The standard budget is 100,000,000 instructions, and
`lina_standard_budget()` returns it. The native CLI and a new session
start from it, so a program that finishes in one place finishes in the
others. `run --budget OPS` sets another positive count for the CLI,
`lina_vm_set_budget` for a session, and each one-shot export takes its
budget from the caller. Capture, row and frame limits still apply.
The top-level lines share one budget. Each top-level check has the same count
for itself, so a check that never ends fails alone and a file can have many
checks. A child evaluation gets no such shares: all of it charges the line or
the check that started it.
An embedder that sets a session budget supplies an absolute remaining count,
replacing the default. To use the same limit as the CLI, leave the initial
session budget in place or pass `lina_standard_budget()` when starting a
new bounded entry.

Native `check` and `run` use `lina.load` to resolve quoted imports and
standard kits. Check mode lowers reachable functions without invoking them.
The root script path is `sys::arg(0)`. `sys::args()` contains only the
arguments after the separator. JavaScript imports need a JS host.

`int::random(limit)` and `float::random(limit)` share a stream. A
`with Random = Random::seeded(seed) { ... }` region uses the same
deterministic sequence in AOT and the VM. The native CLI seeds
unscoped draws from the OS. The browser runner supplies a fresh seed
from Web Crypto when available. Hosts calling the VM exports directly
can pass their own seed to `lina_run_with_seed` for a one-shot run.
For a resident session, call `lina_vm_set_seed(vm_id, seed)` after
compile and before the first guest instruction. The seed is an unsigned
64-bit word, passed as a BigInt in Wasm. The setter returns `-1` for an
invalid handle or `-2` after execution starts. A reboot can compile a
fresh session or restore a checkpoint captured before boot. Session
snapshots include both the scoped and unscoped RNG state. Draws default
to the zero seed when a host supplies none.

**Run trusted code only.** Native scripts can read and write files, inspect
the environment, access the network and start processes. The builder emits
an allowlist of Blood adapters from the checked `@blood` declarations in
`lina/std`. A reachable bound function must match the registered target,
parameter and result types, `@hub` usage and exact set of `@needs` capabilities.
These annotations describe the required host services. The native CLI
grants them. Neither a child VM nor an embedded source call receives the
native dispatch callback. The Wasm build excludes `lina.sys` entirely.

The allowlist has two halves. The pure half holds the `lina.rt` helpers and
the regular expression functions of `lina.sysx.regex` that take no hub and
declare no `@needs` (the functions behind `std::bits`, `std::regex` and
`std::unicode`, for example). Every build has it, and every run may call it:
a child VM, a session, the embeddable library and the Wasm module.
It also holds the `lina.rt` function of each method of `str`, `int` and
`float` in the runtime catalog. A method with no step of its own
(`"日本".display_width()`) lowers to a call of that function, the same
function a native build calls.
The functions of `lina.ui` that draw a view offscreen, behind `ui::frame_ok`,
`ui::contrast_ok` and `ui::render_png`, are pure too. The builder stages
`lina/ui` and `pkg/ui` for them without the window code (`window.blood`,
`app.blood`) and without the native desktop sources, so no VM links a window
system and the Wasm module gets no import. `ui::run` needs a native build.
The native half holds the bindings that reach the system, and only the
native CLI has it. The embeddable library and the Wasm module hold no
capability, so a host that wants a terminal, files or a network there
registers a kit whose primitives are `@host` functions.
The existing extern service ABI remains available for column and UI calls.

Each native run creates one `lina.sys.Hub`, one `lina.sysx.sqlite.Hub`,
and one `lina.sysx.http.WsHub`, and closes all three on return.
The process, file-lock, TCP, SQLite and WebSocket kits exchange integer
handles through their hubs. Regex values carry the pattern string. The
native adapters use `lina.sysx.regex` for matching, `lina.sysx.crypto`
for file hashing, `lina.sysx.sqlite` (`pkg/bsqlite`) for SQLite
databases, and `lina.sysx.http` for HTTP clients, WebSocket clients and
local servers. HTTPS and WSS use the early, unaudited `pkg/tls`
implementation.
Adding a primitive requires a checked kit declaration and a supported
argument and result representation in the builder. Rebuild the binary
when the declarations change.

The JSON instructions use Blood's JSON DOM and writer. The VM supports
primitive values, optional values, tuples, lists, string and integer keys,
records and enum variants. A unit variant is a string. Other variants
encode as one-key objects containing a single value, a tuple or named
fields. Decoding uses the checked type and reports field and index paths.
Encoding refuses nesting beyond 128 and output
larger than 16 MiB.

## Execution

Both targets parse and check the entire input on each edit. The browser
retains its Wasm instance and output buffer. The compiler uses the checker's
resolved names, loop slots, coercions, unit scales and world analysis.
`lower.blood` queues each reachable function or closure once. A call names
an entry and passes consecutive arguments followed by captures. Registers
below the global count are absolute. Other registers are relative to the
current frame. Returns copy back only the parameters marked `inout`.
Explicit method implementations on concrete structs can dispatch through
a pact bound. The bytecode has no types, so a function generic over a pact
with a method called as `S::zero()` takes one more argument for `S`, which
picks the implementation (`type_passing.blood`). Other functions take none.

A `machine` block runs as one check after the checks of the file, as in a
native build, also when the block is in an included file. `machine.blood`
turns each clause into a function on the syntax tree and adds a check that
calls `explore::machine_failure` of `lina/std/explore.lina`, the search that
a native build runs too. The loader adds that kit for a file with a block.
A check that fails gives the report of the search: the property that failed
and the shortest steps to it, or the limit that stopped the search. Clauses
that can reach the host (print, files, random numbers, a `@host` function)
are not run, and the check fails and says so.

`vm.lina` owns execution. A register carries a scalar or a handle into
the evaluation's row arena. List appends, indexed list writes, struct field writes and dictionary
updates can mutate private rows in place until
a copy, call or store publishes its handle. Subsequent writes allocate
new rows along the modified path. This preserves nested value semantics
and iteration snapshots.

**Writes in place.** A private row has one owning handle in a register or
another row. Copying a handle shares it. This includes all fields inserted
in newly allocated rows. A transient projection can borrow a row's handle
as input to the next read step. Copies that outlive the path share their
result.

Assignments save their keys before evaluating the right-hand side and
project the write path afterward. Compound assignments also read the old
value before evaluating the right-hand side. A write projection preserves
a child's private mark only when its parent is private. A write-back to a
private parent can move a temporary value into its slot. Persistent loop
binders still share on write-back. A write-back of the same handle leaves
the slot alone. `if key in self.d` borrows the dictionary, and reads the
entry only when the block uses the narrowed `self.d[key]`: a second handle on
the field would make the next write copy the whole row. A mutating list method whose argument is evaluated after the
receiver (a closure or an explicit borrow) projects its receiver the ordinary
shared way, since that argument may capture the parent.

A tuple row has `TUPLE_MARK` in the number of its handle, which equality, keys
and hashes do not read, so a value of any type parameter formats as native
code formats it: `(1, 2)`, not `[1, 2]`.

A dictionary row is a list of keys and values in insertion order. After
lookups have read a row of 32 or more cells eight times over, the machine
keeps an index of its keys beside it, in a `RowSide`. A large set has one
too. The index is not a value: `find_key` gives the same answer without it,
and compaction and rewinding move or drop it with its row. A key that is
removed from an indexed row leaves a hole in its cells, so removal does not
move the entries after it. Once a quarter of the row is holes, or an
instruction needs the plain cells, `settle_row` closes them. Their entry
numbers go to `gone`, so that the entries after them still give their
positions, until an eighth of the row is gone and the index is made again.

A `RowSide` also holds the numbers of a packed row. A list of 64 or more
bytes, integers or floats from the host stays one buffer of that type with no
cells. `len`, indexing, `get` and slices read the buffer. Any other
instruction settles the row first, which gives it cells once.
`settle_operands` names, for every instruction, the operands it settles. Blood
code that reads the heap after a step calls `settle_value` or `settle_all`.

`unique`, `key`, `membership`, `index_of` with a list, and list minus make one
pass with a hash table over `key_text`, the text that two values share exactly
when they are equal. Each charges the budget one instruction for each item it
reads, so one instruction cannot pass over a huge list for free.

A closure that keeps state between calls works on its captures in place
while one register holds it. The VM runs one body for all instances of a
generic function, so such a closure writes its captures back when any
instance changes them. An inline closure captures only the locals that it
uses. A capture shares its row, and the next write to that row copies it.

Direct calls with no world access move `inout` parameters into and out of
the callee. Eligible local arguments to direct calls with no world access
can lend their value for a read, next to arguments that only read
(`peek(m, 1)`). Without the loan, one such call would share the record, the
next field write would copy its row, and that copy shares every list in the
record. Parameters marked mutated by the checker
share at entry, and returning a handle shares it before it escapes.

A function keeps the rows it makes only if it can write a global or has an
`inout` parameter. `find_reach` in `lina/check` answers that, and it follows
pact methods, operators, subscripts and `Show`, which no call names.

**Late values.** Native code works out a `const`, or a top-level `let` that
nothing changes, at its first read. A change through a pact method, an operator,
`==` or `impl Show` counts as a change. The VM does the same for each global that
code can read before its line (`late_values.blood`): a read of one runs the
`Ready` step, which calls the initializer if the value is not there. Any other
early read stops the run and names the global. There is no order to compute,
so nothing moves a line of the program.

**Steps that need a row** (`Index`, `Store`, `Lookup`, `Length` and others)
test their operand with `has_row`. A wrong operand is a bug in the compiler or
the VM. It stops the run with an internal error, and the instance stays usable.

After a scalar return, a function with no world writes or `inout`
parameters releases its temporary rows. Top-level checks also reclaim
their temporary rows after world restoration. At the next allocation
threshold the VM traces rows reachable from registers, compacts them in
allocation order and remaps handles, frame marks and the world boundary.
Shared row writes also schedule a sweep after copying 1,048,576 cells.
This accounts for large dictionaries even when the row count stays low.
Live values may hold 12,582,912 cells and 67,108,864 bytes of text. A check that
passes a limit fails with "memory budget exhausted", well before the memory of a
Wasm instance ends. The VM drops the rows that the check made, and the next check
runs. A top-level line that passes a limit stops the run. The instance can run
the next program in both cases.
The limits of 512 active calls, 1,048,576 registers,
1,048,576 rows and the instruction budget do not bound frontend work. Use
trusted inputs.

Sequential programs run checks in source order and retain intervening
writes. Isolated checks each start from the final world. Failed predicates
are recorded without stopping execution. A runtime fault in a check, or a check
that uses up its instructions or the memory, fails that check with the message of
the fault, and the run goes on after it. Only a bug in the compiler or the VM
still stops the run there. A fault in a top-level line outside a check stops the
run. The CLI reports failed locations.

The native runner accepts a directory of Lina spec files. Use the same
directory with both commands to compare agreement with the spec.

```sh
"$out/lina-vm" --conformance "$spec"
LINA_HOME="$PWD/lina" blood run lina.tools.conformance.main -- "$spec"
```

The VM shares `lina.tools.conformance.parse_cases` with the AOT runner.
It also executes the 13 child and runner checks that the AOT classifier
cannot decide, using the runner's actual declarations up to its first
check. With the original six-file suite the VM agrees on 123 of 126.
The two cases at errors.test.lina lines 35 and 36 expect historical
`absolve` behavior. Lina′ treats it as `catch`. The case at
strings.test.lina line 70 expects a runtime failure for a mutation of
a constant that Lina′ rejects during checking. Neither runner counts
these three as successes.

`use std::vm;` enables `vm::run_source`, `vm::options` and `vm::run_file`.
Each child gets fresh globals, registers, rows, arguments and captured
streams. Children charge their parent's remaining instruction budget.
The default depth is eight and the output limit is 1 MiB. Options can
lower the limits, supply arguments and input, or disable top-level checks.
A child cannot invoke plugins, open a file, grant itself effects, or
terminate the host via `sys::exit`. File requests return an effect
diagnostic. Check records retain the first failure of a repeated site.
Structured template metadata, return-value JSON, generic default pact
methods and some source-level fixed-width operations remain incomplete.

## ABI and host boundary

`lina_source(utf8, byte_count, budget, output, capacity)` returns the signed
UTF-8 result length, negative for diagnostics and zero for invalid UTF-8 or
insufficient space. `lina_report(utf8, byte_count, check_only, budget, output, capacity)`
uses the same convention and emits JSON Lines. `budget` is an unsigned 64-bit
instruction count; a run that reaches it reports "instruction budget
exhausted". Pass `lina_standard_budget()` unless the host has a reason to
choose another count. `lina_run_with_seed` takes its budget after the seed.

`lina_vm_call` returns typed TLV. An enum result arrives as a `Variant` with
its discriminant and payload. A struct arrives as a `Struct` with a
program-local type ID and fields in declaration order. Presentation and any
schema for interpreting those fields belong to the embedder. An outbound
guest call to a `@host` function with a `HostAny` parameter is a separate
path that can carry records by field name.

### Resident state

`lina_vm_state_hash(session, out)` writes 32 raw SHA-256 bytes. It covers the
current continuation, live registers and globals, reachable heap values,
both guest RNG streams, and captured results. It traverses heap values by
contents and excludes arena offsets, sharing, debugger traces, and host
state. Host-backed values contribute their logical handle IDs. The return
is 32 on success, zero for a short buffer, -1 for an unavailable session,
or -2 for an unencodable live value.

`lina_vm_export_state_json(session, out)` and
`lina_vm_import_state_json(new_session, bytes, out)` transport a versioned
checkpoint at a host yield or after top-level completion. Pass the export
bytes through unchanged. Import takes a newly compiled session, matches
globals and record fields by name, relocates named functions, and checks
the suspended call chain and its register layout before committing. The
new session provides the host context and instruction budget. An edit to an
inactive function can take effect on the next frame without replaying the
initializer. Opaque host handles, anonymous closures, active external calls,
and incompatible layouts produce structured errors.

The two migration calls return a positive JSON byte count on success or the
negative byte count of a `{code, message}` diagnostic. Zero means the output
buffer is too short. A refused import leaves the destination unchanged.
The success report has `carried` and `fresh` fields. Layout version 1
requires existing bindings and fields to match and reports an empty `fresh`
list. Supply state produced by the trusted resident host.

### Snapshots

`lina_vm_snapshot(session)` drops unreachable rows and copies the rest once.
`lina_vm_restore(session, snapshot)` then costs only what changed. After either
call no row of the session is private, so the first write to a row copies it
and leaves the row of the snapshot alone. `Machine.clean` counts the rows
that still equal the snapshot. A restore of the same snapshot drops the
rows above it and copies the ones that are missing, which is none of them
unless a check or a sweep dropped some. A restore of another snapshot, or in
another session, copies every row. Registers, frames and captured output are
copied each time.

A function call from the host (`lina_vm_call`) gives its registers back when it
returns or fails, so a session holds as much after many calls as after one.
Registers are the roots of the sweep: a kept one would hold the rows of its
call. A snapshot before each call therefore costs the live state of the page and
what the last call left, however many calls came before. A call that fails keeps
its writes to globals; restore a snapshot to undo them.

### Replies of any size

`lina_vm_call`, `lina_vm_inspect` and `lina_vm_export_state_json` write into a
buffer that the host sizes beforehand, and a short buffer loses the work.
`lina_vm_call_held(session, ctx, name, args)`,
`lina_vm_inspect_held(session, kind, arg)` and
`lina_vm_export_state_held(session)` run once, keep the finished reply in the
session and return its exact byte count, negative for an error's text.
`lina_vm_take_reply(session, out)` copies it out and forgets it. It returns
zero and keeps the reply when `out` is too short. The next held call replaces
a reply that was not taken. For a bad handle, `lina_vm_call_held` and
`lina_vm_export_state_held` return `INT32_MIN`, and the other two return -1. A
call that yields returns zero; when `lina_vm_resume` has finished it, query 11
of `lina_vm_inspect_held` holds its result.

### Packed numbers from the host

A host reply, a yield value or a call argument can carry a list of numbers
without a tag for each one: `[0x0C, kind u8, count u32, elements]`, little-endian,
with the element kinds of `BulkSpan` (1 `u8`, 2 `i32`, 3 `i64`, 4 `f32`,
5 `f64`). It reads as the same list that tag `0x07` gives, and `0x05` still
carries bytes. The VM accepts tag `0x0C` and never sends it, so `std::tlv`
does not know it. The decoder reads the host's buffer in place and builds
rows from it with no value tree between them.

Tool exports in `lina/vm/exports_tools.blood` follow the same UTF-8 slice and
`mut out: [u8]` buffer convention:
- Hashing (`lina.hash`): `lina_fn_links_json`, `lina_pin_page_json`.
- Desktop store extraction uses `lina_store_extract_json(source, includes_json, out)`. The input map supplies page sources by name. The result contains own `items` and a `blobs` map for the transitive scoped closure. Item records carry raw and canonical source, byte and scalar spans, inclusive line ranges, token and scoped addresses, the scoped blob key, and caller names.
- `lina_store_callers_json(source, callee, out)` supplies caller names and inspect overlays. `lina_store_edit_json(source, name, replacement, out)` returns `start`, `delete_count`, `insert`, and `copy_name`. Both edit offsets count Unicode scalars. `lina_store_rename_json(source, old, new_name, out)` returns the renamed source as a JSON string.
- `lina_store_link_json(address, blobs_json, out)` returns a linked `{source, items}` module from the blob map. `lina_store_deps_json(blob, out)` returns its dependency addresses in marker order.
- `lina_shelf_fields_json(source, out)` returns shelf field objects with `schema`, `id`, `kind`, nullable `choices`, `raw`, and UTF-16 `start`. The shelf analyzer omits fields with privacy attributes or legacy privacy comments before serialization.
- Shokado lowering & checked CPU VM (`lina.shokado`): `lina_shokado_lower_json`,
  `lina_shokado_eval_lanes_json`, `lina_shokado_ecs_fuse_json`,
  `lina_shokado_ecs_eval_lane_json`, `lina_shokado_ecs_reduce_json`,
  `lina_shokado_ecs_reduce_lcg_json`, `lina_shokado_slice_map_json`,
  `lina_shokado_slice_map_eval_lane_json`. Each returns `+byte_len` of
  structured JSON (`ok: false` with `diagnostics` on lowering or evaluation
  failure, never a negative length) or `0` on invalid UTF-8 or an undersized
  buffer.
- Editor & LSP queries (`lina.lsp`): `lina_simplify_source_json`,
  `lina_bool_to_enum_source_json`, `lina_match_arms_source_json`,
  `lina_loop_to_tail_recurse_json`, `lina_code_drags_json`, `lina_symbols_json`,
  `lina_inlay_hints_json`, `lina_symbol_at_json`, `lina_dims_json`.

### Coverage and comparison probes

`lina_vm_coverage_plan_json(session, out)` lists the compiled session's
statement, decision, arm, static call, named field, and comparison probes.
Each entry has a plan-local ID and a source path with half-open byte offsets.
Recompiling the same source and kits produces the same IDs. The plan includes
static call sites even when execution takes no path to them.

`lina_vm_coverage_control(session, enable, reset)` controls capture, with
each flag set to 0 or 1. Capture defaults to off. Reset clears the observations
and leaves the guest and its instruction budget intact. Probes are attached to
existing instruction boundaries. Same-session guest snapshots preserve the
collector's accumulated observations so a host can aggregate multiple trials.

`lina_vm_coverage_report_json(session, out)` returns the cumulative hit and
outcome counts, unique condition vectors, and recent numeric comparisons.
Condition vectors use `-1` for masked leaves, `0` for false, and `1` for true.
Numeric comparisons report original operands as strings and finite distances
as numbers. Reports retain up to 4,096 distinct condition vectors and the
latest 4,096 comparison samples, with drop counts for both. Plan and report
reads return the byte count, zero for short output, or -1 for an unavailable
session. Host code owns corpus scheduling and persistence.

The exported column functions are
`lina_execute` (f64), `lina_execute_f32`, `lina_execute_i64` and `lina_execute_u8`. Each takes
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
−2 invalid program, −3 host refusal, and −4 invalid gather index, integer
arithmetic overflow or integer division by zero. Data-dependent errors leave
prior instructions committed. Native callers also check
`blood_last_trap_code()`.

Numeric kernels use f64x2, f32x4 and u8x16 with scalar tails. Less-than
uses SIMD comparison masks and select. Narrow reductions, filters and
gathers widen into f64 scratch columns and convert back, retaining low
bits for byte reductions. Compaction, gather and integer division are
scalar. Signed i64 uses exact checked scalar arithmetic throughout.
Blood 0.0.27 has no `std.simd.i64x2`, so there is no vector form to use.
Float and integer collects with two reads of the binder or one read
and a literal broadcast lower to add, subtract, multiply or divide.
Strict comparisons of a binder with a numeric literal in an identity
collect produce a mask and compact matching lanes in order. Other filters,
ranges and more complex bodies use register loops.

The sole Wasm import and native host symbol is
`lina_plugin(u64 handle, u32 method, const u8 *request, size_t bytes,
double *column, size_t rows) -> i32`. The host owns handles and capability
checks. Do not retain pointers or reenter with overlapping buffers. The VM
accepts this extern signature with a mutable list or span, including
a checked subspan of an inout parameter. The VM packs arena values into
borrowed contiguous buffers and writes back only the affected cells.
The native and JS demo hosts allow (7, 255) with an empty request to
increment the first cell and (1, 1) with an empty column to deliver a UTF-8
view outline. Unknown operations return a nonzero status. Wasm i64 handles
arrive in JavaScript as BigInt.

## Live view proof

Select `ui-counter` and edit the starting name. The frame panel receives
the updated heading and control labels from `ui::Face.view`. Counter, Temperature Converter, Flight Booker, Timer, CRUD, Circle
Drawer and Cells run their existing checks using VM closures, as does
the additional todo example. The host receives text, with no executable
callbacks. The demo has no native widget renderer or continuous tick driver.

`web.mjs` measures first source execution from resident Wasm bytes and
100 warm runs. For the UI examples it alternates source edits and records
the time to the host's decoded frame separately from full evaluation
including checks. Pass extra standalone .lina paths after vm.wasm to
measure their full JSON reports in the same harness. Measurements exclude fetch, DOM layout and paint. A
new instance in the same process may reuse engine compilation work.
