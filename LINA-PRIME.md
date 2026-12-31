# Lina′ blueprint

Status: approved by the owner on 2026-12-28 (architecture A, value semantics, M1-M5).
Supersedes the architecture claims in `PICKUP.md`.

## 1. Recommendation in one paragraph

Lina′ keeps **Lina's surface syntax** (cleaned up) and gets a **new frontend
written in Blood** under `lina/`: parser, resolver and a Lina′ type checker
(nullability, units, refinements, pacts, properties, operators, derived
types). That frontend **elaborates each Lina′ item into ordinary core Blood**
and hands it to an **unmodified, pinned Blood toolchain** for ownership
checking, proving, the VM, native code, WASM, the store and incremental
verdicts. Lina's Rust `compile`, `vm`, `jit`, `wasmgen`, `bcgen`, `plgen` are
not ported: Blood's backends replace them. The Blood compiler itself is
changed only where elaboration cannot express something, one small
upstreamable delta at a time.

## 2. Why not the other two shapes

| Shape | What it means | Verdict |
|---|---|---|
| A. Frontend in Blood, elaborate to core Blood (recommended) | Lina′ owns meaning; Blood owns bits | Benchmark already runs when elaborated by hand (see Evidence). Near-zero merge surface against upstream. |
| B. Evolve Blood's own `syntax`/`check`/`own` into Lina (the `PICKUP.md` premise) | One language, Blood spelling plus deltas | 8 of 19 day-one features are rejected by Blood today and need checker or ownership changes in the files upstream edits most. Upstream landed 5,578 commits in the last 7 days with a zero-back-compat rule; the one 12-file alias delta already in flight was touched by 6 upstream commits in under 7 hours. New syntax also cannot be used inside `compiler/` or `std/` until a seed bump. It would also force Blood spelling (`Option<T>`, `.Some`, `mut`/`move`) on every Lina program. |
| C. Frontend emits BIR directly (audit 1's pick) | Skip Blood's checker and ownership pass | BIR is an unversioned-for-outsiders internal wire (v32) with a fail-closed ownership verifier. We would rewrite the equivalent of `check` + `own` + `cfg` (about 135k lines of Blood) and lose direct use of `std`/`pkg`. Keep as an escape hatch only. |

`PICKUP.md` is also internally inconsistent: it says "one pipeline, no second
frontend" and then queues a transliteration of Lina's Rust parser, solver,
bytecode compiler and VM (about 205k lines) that the one pipeline would never
call.

## 3. Semantics: what Lina′ changes on purpose

- **Mutable value semantics everywhere.** Today Lina structs and lists are
  GC-shared references (`let same = account; same.deposit(1)` changes
  `account`). In Lina′ a binding or parameter is its own value; mutating it
  never changes anyone else's. In-place mutation of a caller's value stays
  explicit through `inout`.
- **How it is paid for.** The elaborator turns a parameter the body mutates
  into a Blood `move` parameter; the caller moves on last use and clones only
  when it keeps using the old value. No reference counts at run time. If
  measurement later shows large retained-and-modified values (undo history),
  add reference-counted copy-on-write buffers inside the `lina.rt`
  collections; user code does not change.
- **Meaning lives in types, bits at run time.** `T?` is `Option<T>`; units and
  `At<T>` are checked by the Lina′ checker and erased to plain numbers;
  newtypes erase to their base; refinements become Blood `where` types or a
  checked constructor returning `T?`.

## 4. Feature mapping (day-one list)

| Lina′ feature | Where it is decided | Elaborates to | Blood change needed |
|---|---|---|---|
| By-value mutation (`r.people.add(..); r`) | Lina′ checker + last-use analysis | `move` param, move or `.clone()` at call | none |
| `T?`, `null`, narrowing, `??`, `let x = ..? else` | Lina′ checker | `Option<T>`, `if x is .Some(v)`, `let .Some(v) = .. else` | none |
| Postfix `?` on `T?`, bailing out to the state value | Lina′ checker | `let .Some(v) = e else { return r }` | none |
| `.add` = `.push`, `+= [p]`, `.last`, properties without parens | Lina′ resolver + `lina.rt` | method calls | none |
| `Selectable<T>` | library (`lina.rt`) | generic struct + methods | none |
| Derived `Draft<T>` / `Builder<T>` | Lina′ frontend (it sees the struct) | generated `TDraft` struct + `build() -> T?` | none (Blood's own `@derive` cannot emit generic companions) |
| Units (`10s`, `K`, `px↔`, `px↓`, `snorm`, `unorm`), `.to(1s)` | Lina′ checker (port `shared/units.rs` incl. 6 axis parity slots; postfix `@word` axis tags and `axis` declarations were removed — a distinct meaning of the same unit is a refinement (`type Wealth = usd where it >= 0usd`) or an opaque struct, and direction ends use the glyphs (`↑`, `↓`); construction follows `units.rs` / `lina.unit.direction.signed` convention claims rather than `lina.unit.axis` sign folding because 9 owner files depend on it; `lina.unit.direction.refuse` and `lina.unit.direction.endless` follow the stricter spec rules) | `f64`/`i64` | none |
| `At<T>`, `@0s` | Lina′ checker | base number | none |
| Operators on user types, `[]` | Lina′ checker | method calls | none |
| `where` refinements | Lina′ checker; Blood prover for intervals | Blood `where` type or checked constructor | none at first |
| Sum types, `match`, pacts, generics | Lina′ checker | `enum`, `match`, `trait` | none |
| `f"..{x}.."` | Lina′ parser | Blood interpolation / `lina.rt` format calls | none |
| `check` lines | Lina′ parser | Blood `test` blocks (cached by receipt) | none |
| Effects `needs`/`with` | Lina′ checker | `needs`/`provide` layers | none |
| `ui::Face` | `lina.ui` adapter | Blood `pkg/ui` (`draw`/`on`), native + `pkg/ui/web` | none |
| Stored capturing closures | not expressible | (named functions and non-capturing lambdas store fine) | **yes, first real compiler delta**, or defunctionalize per module |

## 5. Milestones (each ends in a runnable program, not a layer)

1. **M1 Pure logic with checks.** A Lina′ file with structs, functions,
   units and `check` lines parses, type-checks and runs its checks through
   `blood test`. Target program: a timer model (`step`, `progress`, unit
   arithmetic).
2. **M2 The owner's `create`.** The 4-line benchmark compiles verbatim:
   value mutation, `.add`, `?` bailout, `Selectable<T>`, `.last`,
   `Draft<Person>`. Checks pass; a caller that keeps the old roster sees it
   unchanged.
3. **M3 Live UI.** A counter and the CRUD roster as `ui::Face` run natively
   and as WASM in a browser from one source; record WASM size and
   edit-to-pixels time.
4. **M4 Conformance and corpus.** Lina's `spec/conformance/*.test.lina`
   passes; measure how much existing Lina code depends on shared-reference
   mutation and write the migration rewrite.
5. **M5 In-process integration.** `.lina` files become first-class store
   inputs (no generated files on disk), diagnostics carry Lina′ spans, LSP.

State on 2026-12-28 (run `lina test lina/examples` for the live answer):

- **M1 done.** `lina test lina/examples/timer.lina`: 7 checks through
  `blood test`, about 1.2 s cold, about 1.0 s after a code edit, 13 ms when
  nothing changed.
- **M2 done.** `lina/examples/roster.lina` holds the owner's `create`
  verbatim; it elaborates to a Blood function that takes the roster by
  `move`, gives it back untouched when the form is incomplete, and passes
  ten checks including the one that the caller's old roster is unchanged.
- **M3 done for four apps.** `lina/examples/ui/counter.lina`, `timer.lina`,
  `crud.lina` and `todo.lina` are Lina′ sources: `impl ui::Face` gives the view, `check`
  lines drive it (`ui::click`, `ui::type_text`, `ui::toggle`, `ui::drag`),
  and a top-level `ui::run(title, model)` or `ui::run_ticking(title, model,
  on_tick)` opens the window. `lina build FILE.lina` gives a native binary
  (about 1.5 MB); `lina build FILE.lina --target web -o DIR` gives a folder
  with `surface.wasm` (about 910 KB, no imports), the host scripts of
  `pkg/ui/web` and a page, checked in Chrome. `lina build --target web --watch` rebuilds on save in about 2 s and the
  open page reloads itself. Programs with a window are generated in their
  own light workspace (`~/.cache/lina/<key>/ws-ui`, a mirror of the toolkit), so
  a new file is checked in about 8 s instead of 19 s and an added check in
  about 7 s instead of 12 s. Left: `ui::list`, window size and theme on
  `ui::run`, keeping the model across a reload.
- **M4 in progress.** `lina.tools.conformance` runs Lina's six conformance
  files for real: 126 cases, 110 agree, 2 disagree (both are checks the
  Rust implementation itself marks as drift), 1 refused (a constant changed
  with `push` is caught when compiling instead of when running), 13 need
  Lina's own VM (`std::vm::run_source`). `lina.tools.check_corpus` checks
  the 217-file Lina corpus: 92% parse, 31 files check cleanly; most of the
  rest name library types such as `Tensor` that Lina′ does not have. The
  language now has enums with methods, `match` with exhaustiveness and
  patterns, tuples, generics, pacts with bounds and operator pacts, `T!`
  with `raise`/`catch`, dicts, type aliases, loops, `for`-collect,
  f-strings, `print`, closures as values, `where` and `ensures` clauses,
  refined types, `opaque` types, `Id<T>`, nullable narrowing, optional
  access (`?.`), chained comparisons, bitwise operators, whole-number
  division and `Percent`. A top-level `check` reads the world the whole top level left
  (`check.world`).
- **Edit-to-verdict.** Generated tests are named `check N`, so editing a
  check line re-runs in 0.1 to 1.6 s instead of 10 s; `--watch` re-checks
  in about 0.4 s warm; `lina test DIR` runs a folder (70 example and
  benchmark files in about 30 s warm).
- **M5 started.** `lina lsp` is a language server computed in-process from
  `lina.syntax` and `lina.check` (diagnostics in under 1 ms, hover with
  units, definition, symbols, completion). A run-time trap is reported at
  its `.lina` line and column through the emitter's line table.
- **Cost of value semantics, measured.** `lina/bench` holds seven programs,
  each beside a hand-written Blood twin; `blood run lina.tools.bench.main`
  prints the table. With last-use moves (`lina/elab/liveness.blood`: a
  value is moved instead of cloned at its last use on every path, and
  Blood's checker refuses a wrong move) the to-do model went from 18.7x to
  0.81x of the Blood twin, the enum-tree interpreter from 7.8x to 1.7x,
  n-body, matrix multiply and word frequency are at 1.0x, string building
  1.3x. Sorting and grouping is still 4.2x: each dict bucket is cloned on
  read and written back.
- **Machine level.** Fixed-width numbers (`u8` to `u64`, `i8` to `i32`,
  `f32`), `span<T>` and `inout span<T>`, the eight 128-bit SIMD shapes,
  `extern service` imports and `@export` with `lina build --emit
  cdylib|staticlib`. `lina/examples/columns.lina` is a column kernel that
  builds to a 4,223-byte WebAssembly module with one import, one export
  and `f64x2` instructions.
- **Programs that talk to the system.** `sys::args`, `sys::stdin`,
  `sys::exit`, `fs::read`/`write`/`exists`, `int::random`; each becomes a
  Blood capability on exactly the functions that reach it.
  `lina run lina/examples/wordcount.lina -- FILE` prints what `wc` prints.
- **Effects.** A function says what it `needs { Clock }` and calls
  `Clock::now()`; a caller supplies a handler for a region with `with
  Clock = handler { ... }` (`with Clock = &tick { ... }` lends a handler
  whose state the region changes). `time::now_ms()` and `int::random` run
  on the built-in `Clock` and `Random`, so a `check` can pin the time and
  the seed. A handler is passed as a hidden generic parameter, the same
  way top-level state is, so calls are direct and nothing is shared.
  A function that installs a handler for its callback says so after the
  parameter (`fn under(run: () -> int needs { Clock })`), and a closure
  given there may use the pact with no handler around it; a function and
  a closure that share one lent handler need nothing written, the
  function hands it over for each call (`lina/examples/callback_needs.lina`).
  A closure kept as a value cannot use a handler from outside it.
- **Grants.** `use "./kit" granting { io, Clock };` limits what a kit's code
  can do: its functions, closures and macros, and every file it includes.
  The names are effects (`doc`, `net`, `rng`, `yield`, `io`, `time`,
  `inference`, `any`, `unaudited`) or pacts the kit can ask its callers
  for. `granting {}` allows neither. A file gets only what every include path
  to it allows. A call whose target is not known, such as a function passed as
  a value, needs `unaudited`. The checker refuses the rest on every route.
  Without a clause a kit is not limited.
- **A second engine.** `lina/vm` (built by a separate agent on this
  frontend) checks a source and runs it on a register tape in 0.19 ms
  natively and 12 ms cold in a browser, for the subset it supports; see
  `lina/vm/DESIGN.md`.

Decisions the lead made where the Lina spec was silent or value semantics
forced a choice (each has tests beside the code that implements it):

- Refined types are `type Port = int where 1 <= it <= 65535`: their own
  type, accepted wherever the base is wanted, built from a base value only
  when the checker can prove the condition or through `Port::from(x) ->
  Port?`, and erased to the base type in emitted Blood.
- A window is opened by a top-level `ui::run(title, model)` or
  `ui::run_ticking(title, model, on_tick)`, once per program; `--target
  web` is the one name for the browser build.
- `~/` is a spelling of `÷` (truncating), as the spec says; there is one
  rule and one runtime call for both.
- A top-level `let` that functions change is one value threaded through
  the functions that touch it (a hidden `LinaWorld` parameter), because
  Blood has no mutable globals and nothing in Lina′ is shared.
- At the host boundary a borrowed run of elements is `span<T>`: readable,
  cut without copying, writable element-wise as an `inout` parameter, never
  stored or returned. Fixed-width numbers (`u8` to `u64`, `i8` to `i32`,
  `f32`) never mix silently with `int` and `float`.
- Value semantics stay exact; the emitter may move instead of clone only
  at a last use, which Blood's own checker verifies.
- An `inout` argument is written `f(&place)` at the call site, for every
  type including spans; `inout` is written only in the declaration.

### Owner direction for `lina/ui` (recorded 2026-12-29, not yet built)

Fast UI contact sheets and composable model exploration are to be a native
`ui::Face` capability on Blood's `pkg/ui`, not separate tooling:

- Offscreen contact sheets over (scenario x viewport 390/768/1440 x theme
  light/dark), rendered in milliseconds.
- Frame invariants over the pixels and layout boxes actually rendered:
  text legible against its real background (WCAG contrast), no unintended
  occlusion or clipping, bounded popover and modal stacks, no dead clicks.
- A state-space explorer over the value-semantic `Model`: copy, branch and
  shrink arbitrary click sequences (for example four popovers opened in a
  row that never close) and put the failing trace on the contact sheet.

`lina/ui` therefore keeps three hooks clean as `ui::Face` grows: a pure
step (model, event) -> model, an enumeration of the controls a frame
offers, and an offscreen frame. Value semantics is what makes the explorer
cheap: a model is a value, so a branch is a copy.

Where things live: `lina/syntax` (lexer, parser), `lina/check` (types,
units, nullability, members, closures), `lina/elab` (Blood text),
`lina/rt` (runtime library), `lina/ui` (views on `pkg/ui`), `lina/cli`
(the `lina` command), `lina/tools` (measurement), `lina/examples`.

Two tracks from M1 on. Workhorse: write the real target programs and the
conformance harness against whatever exists, logging each friction point.
Toolmaker: frontend, elaborator, `lina.rt`. Whichever finds the cleaner
boundary takes over the other's piece.

## 6. Fork policy

- Pin upstream at the current base (upstream `dev` at `b0df23392`, built
  with the Blood 0.0.27 release; lifted from `0d7826d7f` and 0.0.26 on
  2026-12-30). Lift deliberately, never track. A lift is gated with the
  new `blood` binary under a private `BLOOD_CACHE_DIR` before the live
  toolchain and `origin/lina` move together.
- All Lina′ code lives under `lina/` (ours, no merge surface). The fork is
  ours to edit: a change to `compiler/`, `std/` or `pkg/` is allowed when it
  gives the cleaner design, stays minimal, and goes in its own labeled
  commit, because each one is merge surface at the next lift.
- Push only to `origin` (`haydenflinner/blood`).

## 7. Known risks and open items

- **Lina is large.** The spec has 27 chapters (Datalog, Z-sets, multiple
  dispatch, macros, child programs, bit syntax). The Rust implementation is
  345,629 lines with 1,826 tests. Lina′ starts as a core subset and grows by
  benchmark; some chapters may never carry over.
- **Scripting feel.** Lina's VM starts instantly; `blood run` on a trivial
  script takes about 2s here and `blood test` about 1.7s. M1 must measure
  this before more is built on it.
- **Editing in the browser.** Blood compiles ahead of time with clang. Demos
  can be precompiled WASM (as blood-lang.org does), but compiling Lina′
  inside a browser is unproven: nobody has built Blood's checker or VM for
  WASM.
- **Double checking.** Each item is checked by Lina′ and again by Blood. Any
  Blood diagnostic on generated code is a Lina′ compiler bug and must be
  reported as one.
- **Semantic break.** Value semantics changes the meaning of existing Lina
  programs that mutate through aliases.
- **Debt: a group signal runs `/bin/sh`.** `kill_group` in
  `lina/sys/process.blood` signals a process group by running the `kill`
  built into `/bin/sh`, because `std.sys.Process.kill` takes one pid and
  refuses a group. Remove it when the build uses the fork's own std: add a
  group signal to `std.sys.Process` and call that. (The fork has issues
  turned off, so the debt is recorded here and beside the function.)
- **Debt: the VM kit registry finds its box by scanning.**
  `lina_vm_register_kit` takes no handle, so `lina/vm/session.blood` keeps
  one `KitRegistry` in `std.hot` and finds it again by trying slot numbers
  with its typed key (`claim_existing_kit_registry`). That reads the layout
  of a `std.hot` handle, which `std.hot` does not promise. Remove it when
  the build uses the fork's own std: add a lookup by key to `std.hot`.
- **Open: a `let` takes its type from its value only.** Lina also reads a
  `let`'s type from its later use; Lina′ does not, so a `let` whose value
  leaves a type parameter open (four in dsa's `memex_tui_chrome.lina`) must
  write its type. The owner deferred the inference until after Wave 3.
- **Effect pacts have no Blood trait.** A Blood trait method declares no
  `needs`, so a pact with an impl method that reaches a host effect or a
  hidden hub (`Checked.effect_pacts`) is emitted as its impls' own functions
  and a closed enum for `with`. A direct call goes to the impl of the
  receiver's type, and a generic function that calls the pact is written
  once for each concrete type. Such a function declares what any impl needs,
  so a program that only uses `MemoryTty` behind `<D: Tty>` still declares
  the terminal capability. Open: a pact with type parameters, associated
  types or a generic impl keeps its trait and is still refused by Blood when
  an impl has an effect; a default body with an effect of its own that no
  impl has is refused too; a method without `self` (`T::make()`) cannot
  choose its impl.
- **Two generic `inout` parameters mean one copy for each type.** Blood lets
  a `mut` argument of a generic type hold a view of another one, so both
  stay borrowed after the call. A generic function with two or more `inout`
  parameters of generic types is therefore written once for each concrete
  type. (The copy-in/copy-out tuple it used before did not build with a
  return value and could not return early.)
- **Only the native `lina-vm` reaches the terminal (decided).** `lina-vm`
  binds `lina.sysx.tty` and the pure `lina.rt` helpers behind `std::bits`
  and `std::unicode`. `liblina_vm.a` and `vm.wasm` stay free of
  capabilities: all access to the system crosses `lina_host_call`. A host
  that wants a terminal there registers its own `/std/tty.lina` kit whose
  primitives are `@host` functions. Every VM build runs the pure `lina.rt`
  helpers (no hub, no `@needs`), `str.graphemes()`, and each method of
  `str`, `int` and `float` that has no VM step through its `lina.rt`
  function, so `std::bits`, `std::unicode` and the drawing half of
  `std::tui` run there. Open: those two builds refuse a program at compile
  time when a `@blood` function that reaches the system is reachable, also
  through an impl the program never constructs: a function with a `Tty`
  bound is refused for `MemoryTty` too, because the bundled `SystemTty` is
  behind the same pact.
- **`std::duckdb` (flat `DuckDb`) is for native builds only.** It is the
  columnar twin of `std::sqlite`, for data that is appended and then read
  in bulk (a usage archive, spans). It links the system's `libduckdb`
  through `pkg/duckdb` (`brew install duckdb` on macOS; `libduckdb` in the
  linker path on Linux), and only a program that names it gets that
  dependency. `lina-vm` does not bind it: a `lina-vm` that linked
  `libduckdb` would not start on a machine without the library. A program
  that uses it is refused there by name.
- **The VM can write through a private field in place.** Writes such as
  `self.cells[i] = v` and `b.items.push(v)` reuse private rows on the
  path. A shared row still copies on write, preserving earlier snapshots.
  Direct calls without world access can move `inout` arguments through
  the call. The JSON run report includes the number of cells copied by
  copy-on-write stores. See "Writes in place" in `lina/vm/DESIGN.md`.

## 7a. Differences from Lina on purpose (the list for corpus migration)

Each line is a rule of Lina′ that makes some existing Lina program need an
edit. `lina migrate --write` makes the edits marked (auto) over a whole
multi-file program; the others are hand edits and should stay few.

Language:

- **A value is its own.** Assigning or passing a struct, list or dict copies
  it (Lina shares that storage: a member write `p.f = v` reaches the caller).
  A function that writes a member of a struct, list, dict, set or tuple
  parameter (a field or index assignment, a mutating member call, or a lend
  with `&`) and does not give the whole parameter back is refused as a lost
  change, whether or not it reads the parameter afterwards; storing a whole
  scalar parameter again (`n = n + 1`) stays legal. The fix is `inout` on the
  parameter and `&name` at the
  call (auto), and a temporary passed to such a parameter is first bound with
  `let` before the enclosing statement (auto; left with a note inside a lambda
  body, on the right of `&&`, `||` or `??`, in a handler, and in a one-line
  braced block). `lina migrate`
  accepts multiple files or directories and repeats dependency-filtered passes
  until a run converges (including rewriting callers of already-`inout`
  parameters). Remaining hand edits for value semantics and imports:
  - `tools/memex-wasm/wasm-guard.lina:350` and `:358` (`add_wanted_imports`
    mutates `wanted` via a list returned by `wanted.get(c[2])`; declare
    `inout wanted: {[str]}`, re-read `let cur = wanted.get(c[2]) ?? []`, push,
    and assign back `wanted[c[2]] = cur`).
  - `tools/memex-wasm/wasm-guard.lina:419-420` (calls `regex::is_match` without
    `use std::regex;`).
  - `tools/lib/pyjson.lina:339` and `:424` (calls mutate a parameter across an
    aliasing or non-place site that `lina migrate` notes and leaves unchanged).
  - `tools/memex-usage/refresh-usage.lina:1578` and `:1664` (`let models =
    days[day]!` copies the inner dict, so the writes to `models[r.model]`
    never reach the outer one; write the copies back: `days[day] = models;`
    and, at `:1578`, `sess.days = days; live[sid] = sess;`. `lina check` does
    not refuse these yet: the copy is read again in the same statement, and
    one of them is inside a closure body).
  - `tools/memex-usage/refresh-usage.lina:1664` (`let models = by_day[day]!`
    copies the inner dict, so the writes to `models[r.model]` never reach
    `by_day`; add `by_day[day] = models;` after the write. `lina check` does
    not refuse this one: the copy is read again in the same statement).
- **`for x in &xs` changes the items in place.** In a plain
  `for b in blocks`, `b` is the loop's own copy, so `b.gen = gen` is refused
  as a lost change (Lina writes through to the list). `for b in &blocks
  { b.gen = gen }` makes `b` the item itself: it can be assigned, changed
  through fields and indexes, and passed as `&b`. The list must be a place
  that can be changed (a local, a field or index of one, an `inout`
  parameter, a top-level `let`); a by-value parameter still has to be
  returned. The body may not name the list (`blocks`), and the loop has one
  variable and builds no list; an index loop covers the rest. `lina check`
  refuses the old `for inout b in blocks` and Rust's `for b in &mut blocks`,
  naming `for b in &blocks`, and `lina migrate` rewrites the old form and a
  plain loop whose copy loses a change.
- **One level of null.** `T??` is `T?`. A variant pattern matches a `T?`
  value directly.
- **Float `==` is refused.** Compare with a tolerance or an ordering.
- **Closed per-program typed errors; raised templates render to `str`.**
  `raise` accepts text (`str`), template strings (`t"..."`, rendered to `str`
  where raised), and concrete non-linear `enum` or `struct` values. Each
  compiled program synthesizes one closed `LinaError` enum (`Text(str)` plus
  one variant per distinct raised type) and elaborates `T!` to
  `Result<T, LinaError>`, wrapping host `@blood` `Result<T, str>` errors as
  `LinaError.Text` at the boundary. `lina.check` infers each function's closed
  raised-type set to a fixed point across `?` and direct `T!` returns, and
  checks optional `T!ErrType` / `T!(E1 | E2)` annotations when written. In
  `catch |e|` (and `absolve |e|`), `e` is `str` when the caught set is
  text-only, `E` when it is one concrete type `{E}`, and the closed error
  value when mixed — matched exhaustively by type, variant, or struct pattern
  without a `_ =>` arm (an arm outside the caught set is refused as
  unreachable), while `f"{e}"` and `str` slots format via `Show`. A selective
  `catch { Pattern => expr, .. }` (also after `try { .. }`) handles only what
  its arms match and re-raises the rest unchanged; the variants it handles
  outright leave the caller's set (`{Locked, OverQuota}` after
  `StoreError::Missing { .. } => ..`), so a later `catch` neither needs nor
  accepts an arm for them, and in a function that cannot fail it must handle
  every error. The TypeScript generator refuses it and typed raises. The
  `std::fs` and `std::Path` kits raise `fs::IoError` (`NotFound`, `Denied`,
  `Exists`, `NotDir`, `IsDir`, `NotEmpty`, `Busy`, `Invalid`, `StorageFull`,
  `ReadOnly`, `TooManyOpen`, `TimedOut`, `Other`, each with the `path` the call
  named, the host `code` when the system gave one and the host `message`;
  `fs::read_opt` and `fs::read_bytes_opt` give `null` only for `NotFound`), `Sqlite` raises
  `sqlite::SqlError` (`Constraint`, `NotFound`, `Syntax { at }`, `Busy`,
  `Closed`, `ReadOnly`, `Io { path }`, `Invalid`, `Other`) and `std::http`
  raises `http::HttpError` (`Status { url, status, body }`, `Connect`, `Tls`,
  `Timeout`, `Invalid`, `Server`, `Other`), so a caller writes
  `IoError::NotFound { path, .. } => ..` instead of `e.contains(..)`;
  `json::decode` raises `json::DecodeError` (`Syntax`, `MissingField { path,
  field }`, `WrongType { path, expected }`, `UnknownVariant { path, name }`,
  `Refinement { path }`, each with its `message`; `path` has no leading `.`)
  and checks each `where` refinement of the target type, so a `Port` of 99999
  or an empty `NonEmpty` fails as `Refinement` instead of decoding (`--vm`
  refuses a decode of a refined type; the TypeScript generator refuses a
  pattern on `json::DecodeError`). `cli::parse` still raises `str`; a `str`
  method on a typed error is refused with that hint, and `f"{e}"` still gives
  the old message. Because a
  raised template is rendered to `str` where raised, `e is Template` and
  `e.holes()` on a caught error remain refused (`host/web/lessons/tyro-kit.lina`,
  the block at lines 988-990 and the `check _bad_flag_holes == 2` line).
- **There is no `any` type.** Write the concrete error type (or `str` for
  text errors), or omit the type annotation on `catch |e|`
  (`tools/memex-bots/botd.lina:632`).
- **Union types (`T | Undef`) are not in native Lina′.** The files that use
  them (`host/web/memex/*.lina`) are served by the TypeScript generator and
  the VM.
- **A type test that can never hold is refused**, not false.
- **A top level with host effects runs once**, in source order, with its
  checks in place. A top-level `let` with a pure value is still a constant.
- **Comments are `//`.** A leading `#` line (literate headings in some
  lesson files) is not a comment. Rewritten automatically by `lina migrate`
  (auto, before loading).
- **A closure that can outlive its call holds its own copy of what it
  captures.** It may change that copy when it is the only owner: no other
  closure that outlives the call changes the same local, and the function
  does not read or write the local after it makes the closure. The state is
  then part of the closure value: copying the closure copies the state
  (`let fork = next` gives two independent counters), and a call that
  changes state needs a place it can change (a local, or an `inout`
  parameter called as `run(&next)`; a call through a by-value parameter is
  refused as a lost change). It may not capture an `inout` parameter. A
  closure that cannot outlive the call may share and change freely: a lambda
  written in the call of a higher-order method, a lambda passed to a function
  parameter that is only ever called (or passed on to another such
  parameter), and a local closure that is only called by name. Lina captures
  by reference everywhere. One limit: a function that itself reaches a
  process, a socket, a database or a websocket takes its callback as a
  closure that holds copies, because Blood refuses the host handle being
  used by the function and by its callback in one call.
- **Shared mutable capture across outliving closures is refused by design.**
  Two outliving closures may not both change the same local, and a function
  may not read or write a local after making an outliving closure that
  changes it (8 sites across 1,293 `tools/` scripts, excluding
  `memex-blood-port`). There are no hidden heap cells or shared slots, so
  values of `ui::Face`, `machine`, and `std::explore` models stay pure.
  Keep the shared state in a struct and pass that struct `inout` to the
  functions that change it, or return the new value from the closure.
- **A dict read `d[k]` is optional** unless a test in scope shows the key is
  there: `k in d`, an early exit on `!(k in d)`, or an early exit on an `||`
  chain of such tests. Lina raises at run time on a missing key.
- **A catch-all `match` arm after every case is accepted**, as in Lina, and
  left out of the emitted code. Any other arm that can never match is
  refused; Lina accepts those too.
- **An f-string format spec is checked against the value's type.** The
  grammar is Lina's (`[[fill]align][+][0][width][,][.precision][kind]`,
  kinds `x X b o e f %`); a part that means nothing for the type (a sign on a
  string, hex on a float) is refused at check time where Lina ignores it.
  Floating-point quantities (`Quantity`) accept the float specs (radix kinds
  are refused) and integer quantities (`IntQuantity`) accept all integer
  specs: the numeric spec formats the value in its written unit, the unit
  suffix is kept (`f"{3.44s:.1}"` is `"3.4 s"`), and fill/alignment/width
  apply to the whole text including the unit (`f"{3.44s:>8.1}"` is
  `"   3.4 s"`). `lina/vm` currently refuses format specs on quantities.
  Directional unit axes are not on this base (`4396151ea`) yet; they will
  inherit the same `Quantity` / `display_unit` path when merged.
- **A quantity is shown in a unit the program itself writes.** Where the
  program and an imported file write different units for one dimension, the
  program's own unit wins, so a kit that writes `ms` does not change a
  `--timeout <s>` option.
- **`==` and `!=` on an enum that holds a float are refused**, except against
  a variant written out whose own payload holds no float
  (`v == Value::Null`, `v != Value::Bool(true)`).
- **An enum variant is a type** (`E::V`), as in Lina.
- **A refined type written in place** (`id: int where it >= 0` on a parameter)
  that the checker cannot prove at a call is tested when the call runs, and
  a value that breaks it stops the program with the condition and the line.
  A value the checker can show is wrong is refused; a named refined type
  still needs the proof.
- **`Path.remove` removes a directory and what is in it**, as in Lina; a
  symbolic link to a directory is removed as a link.
- **Unknown backslash escapes keep the backslash**, so a regular expression
  in a plain string reads as written; `re"..."` literals are checked when
  the program is checked.
- **Component blocks (`props`, `effect`, `html`, `style`) parse but do not
  check.** They exist for the TypeScript generator only.
- **Linear enums**: the declaration is accepted and a linear value that is
  never used, or is thrown away, is refused. Exactly-once use across
  branches, inside containers and through fields is not enforced yet.
- **`Path::here()` is the folder of the source file** that holds the call,
  fixed when the program is checked, not the working directory at run time.

Library:

- The std kits are Lina′ source (`lina/std/*.lina`) over bound host functions
  (`lina/sys`, `lina/sysx`). A host handle (`Child`, a socket, a file lock)
  is a plain id; using a closed one returns an error value.
- A `Path` fits a `str` or `str?` parameter of a std kit function, and only
  there.
- `archive::zstd_compress` takes a level as in Lina and does not use it:
  Blood's encoder has one setting. The output is a valid zstd frame of a
  different size.
- `list.each(f)` gives the list of results, as `map` does, and its lambda
  may change the variables it captures.
- `str.sed` returns `str`. Raw bytes across `fs`, `bytes`, `crypto`, `http`, `net`, and `process` use `bytes::Bytes` (and `[int]` coerces to `bytes::Bytes` on std kit calls).
- **Default alphabet for string generators**: Lina′ does not yet ship a random or enumerated string generator in `lina/std`, `lina/explore`, or `lina/rt` (old Lina's `Arbitrary` for `str` in `crates/library/src/arb.lina:69` has not been ported; `std::explore` takes caller-supplied actions). Any string generator added for property, fuzz, or explore runs must include all four UTF-8 classes in its default alphabet alongside ASCII: accented Latin (two-byte, e.g. `é`, `ü`, `Ä`), CJK (three-byte, e.g. `日`, `本`, `漢`), supplementary-plane emoji (four-byte, e.g. `😀`, `🚀`), and at least one joined emoji sequence (ZWJ, e.g. `👨‍👩‍👧`).
- **Known string casing limit**: `to_upper`, `to_lower`, and `capitalize` use Blood's simple 1-to-1 scalar mapping (`std.text.upper` / `std.text.lower`), so multi-scalar mappings (`"straße".to_upper() == "STRASSE"`, `"İ".to_lower() == "i\u{0307}"`) differ from old Lina's Rust `str` casing until full SpecialCasing is used.
- Killing a whole process group is not available: the granular host surface
  has no call for a negative pid, and this work does not widen it.
- `pkg/tls` behind `std::http` is unaudited (Blood's own statement).

Where the takeover stands is measured, not listed here: see the receipts
file named in the final report (binary sizes, build time and memory, the
smoke table of the owner's own commands).

Running:

- **`lina run` builds natively and keeps the build.** An unchanged program
  starts its kept build at once (a run stamp records the size and change time
  of every source, std kit, runtime file and the `lina` binary). `--vm` runs
  on the bundled VM with no build; `--json` needs the VM.
- **`lina` finds its sources beside its own binary** when `LINA_HOME` is not
  set: a folder that holds `lina` next to `rt/`, `sys/`, `sysx/`, `std/` and
  `pkg/` is complete. `<cwd>/lina` is the last choice.
- **`lina run` of a file that holds only checks runs the checks**, as
  `lina test` does, so a runner that starts each suite with
  `lina run x.test.lina` works. Runs that start side by side take turns
  bringing a shared output folder up to date.
- **`x.test.lina` and `x.lina` are separate generated packages.**
- **`lina test` runs a file whose checks touch files, processes or the
  environment from the caller's folder**, as Lina does; other files run in
  one batched Blood test run. Because Blood's `build.lock` serializes
  concurrent `blood build` and `blood test` invocations, `lina test` batches
  host-test packages into one `blood build --dev` and runs each file as its
  own child process in parallel via `std.sys.run_batch`, printing results in
  file order. Pass `-j N` or set `LINA_JOBS` to override the worker count;
  without either, `lina test` picks a RAM-aware default from online cores
  and free memory with 25% headroom (no arbitrary ceiling). `-j 1` keeps the
  sequential per-file path.

Advice lints:

`lina check` reports non-fatal advice warnings as `warning[NAME]: ...` (and
carries them in `--json` and the LSP without changing the exit code):

- `hungarian_unit`: flags scalar (`int`, `float`, or list/optional of them)
  fields, parameters, `let`, and `const` names ending in `_ms`, `_sec`,
  `_secs`, `_s`, `_px`, `_rad`, `_deg`, `_hz`, `_bytes`, `_cents`, `_bps`, or
  `_pct`. Skips `@blood` foreign declarations, `extern service`, and structs
  or fields marked `@json`, `@wire`, `@serde`, `@rename`, `@repr`, `@ts`, or
  `@proto`.
- `stringly_state`: flags comparing the same `str` local or field path against
  3 or more distinct name-shaped literals (length >= 2, ASCII letter start,
  letters/digits/`_`/`-`) via `==`, `!=`, or `match`.
- `loop_call`: flags calling a function inside a loop with an outer-bound
  collection argument for a parameter that the callee directly or transitively
  iterates or indexes in a loop (list literals and loop-local values are
  excluded), as well as indexing or slicing an outer `str` inside a loop by a
  loop-varying position. Mark a function, `impl` method, or subscript with
  `@scans` to acknowledge the walk.
- `unchanged_loop_item`: flags a `for x in &xs` loop whose body never changes
  `x`; drop the `&` and write `for x in xs`.

To silence a warning for one file, put `//# allow: code1 code2` (blank- or
comma-separated) at the top of the file. An unknown code emits
`warning[unknown_lint]`.

## 8. Evidence (measured on this machine)

- Baseline on branch `lina`: `blood check lina/` ok; `blood test lina/`
  16 passed; `blood check compiler/` ok in 23.6s; dev self-build ok in 43s,
  about 10 GiB peak memory.
- WASM: a new package builds to `wasm32-wasip1` in 6.3s cold; hello world is
  3,152 bytes.
- Spike: the owner's `create`, elaborated by hand to Blood 0.0.26 with a
  generated `PersonDraft`, a library `Selectable<T>`, a stored action
  function and a caller that keeps the old value, compiles and runs (exit 0).
- Gap probes: 4 of 19 features work as written in Blood, 6 partly, 8 are
  rejected, 1 (WASM) now verified above.
- Upstream: 5,578 commits on `upstream/dev` in the last 7 days.
- Blood UI: `pkg/ui` has native macOS/Linux/Windows/iOS/Android backends and
  a browser backend (`pkg/ui/web`) with zero WASM imports. Lina's own repo
  has `ui::Face` with only a terminal renderer.

Full audit reports (scratch, not durable):
`/private/tmp/claude-501/-Users-wow-code-blood/7fb02228-5545-471d-8df3-09bb82cb41d9/scratchpad/lina-prime/`
(`w1-blood-architecture.md`, `w2-lina-requirements.md`, `w3-gap-matrix.md`,
`w4-ui-wasm-host.md`).
