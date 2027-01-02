# Lina′

Edit, save, and get a complete verdict in under a second:

```sh
lina new timer                  # write timer.lina with a struct, fn, and two checks (add --ui for a view)
lina check timer.lina           # parse and type-check with source underlines and did-you-mean hints
lina test timer.lina            # run every check line
lina test --watch timer.lina    # re-run when the file or an include is saved, clearing and printing the verdict time
lina test lina/examples         # run every example, including lina/examples/ui/
lina check --json timer.lina    # machine-readable report (schema_version: 1)
lina test --json timer.lina     # checks, diffs, and refusals as JSON
lina check --compact timer.lina # one line per refusal (also the default when not a tty)
lina emit timer.lina            # inspect the elaborated Blood code and check tests
lina run timer.lina             # run top-level statements (or `lina build -o out timer.lina`)
```

Colors turn on only for a terminal and honor `NO_COLOR`.

`lina test` also runs the top level of a script. A file is a script when its top level has a
statement that does something other than `print`: a call such as `main()`, an `if`, a loop.
The script is then one more check, named `top level`, which holds when the program runs to
its end, so a script that raises or exits with a failure fails its test. A top-level `let`
whose value prints or reaches the host (files, processes, the clock) is worked out once, in
its place; any other top-level `let` is worked out where it is read.
See `lina/examples/script_top_level.lina`.

`lina run` works out the checks of a program as well. Each `check` is worked out in its place
during the one run of the program; one that does not hold is printed with its line, the
program goes on, and the run ends with `N of M checks failed` and status 1. A file of checks
alone has no program, so `lina run` tests it as `lina test` does. A program made by
`lina build` holds no checks.

## The language in one file

`lina/examples/tour.lina` walks through the language with 23 checks; the other files in `lina/examples/` each show one area. The short version:

```lina
struct Cart { items: [str] }

fn with_item(c: Cart, item: str) -> Cart {   // values: the caller's cart is untouched
    c.items.add(item)
    c
}

fn clear(inout c: Cart) { c.items = [] }     // unless the function says `inout` and the caller writes clear(&cart)

fn pace(dist: m, time: s) -> m/s { dist / time }          // units are checked, then erased
check pace(100m, 20s) == 5m/s

type Port = int where 1 <= it <= 65535                    // a refined type is proof the test was made
struct Server { name: str, port: Port }
fn server(name: str, port: int) -> Server? {              // `T?` may be null; `?` returns null early
    Server { name, port: Port::from(port)? }
}
check server("api", 70000) == null

fn parse_port(text: str) -> Port! {                       // `T!` can fail; `catch` ends the failure
    let n = text.to_int() ?? raise "not a number: {text}"
    Port::from(n) ?? raise "out of range: {n}"
}
check (parse_port("http") catch 8080) == 8080
```

Also in the language: enums with `match` that must cover every case, tuples, generics, pacts (`pact Priced { fn price(self) -> usd }`, `impl Priced for Book`, `fn total<T: Priced>(xs: [T])`), dicts, closures, `for .. collect`, f-strings, `where` and `ensures` on functions, top-level state, and fixed-width numbers, `span<T>` and SIMD for code at the machine boundary.

Rules worth knowing:

- `==` works on any plain data, floats included, by IEEE rules (`nan != nan`). Only dict keys and `unique` refuse floats.
- `let d = g.debts[0]` copies the element. Changing `d` and then reading `g` again is refused unless you store `d` back or write `.copy()`.
- A pact stored in a field or list (`l: Shape`) holds any implementer, and a bare `l: Shape` parameter then takes one too.
- A pact method with no `self` is called on the type: `S::zero()` where `S: Scalar`, `Z7::zero()`, or `Self::zero()` in a default body.
- `struct Element @ts(extern) { .. }` and `@ts(extern, "./chart.js") fn draw(at: Element);` declare typed JavaScript for `tsgen` ([tsgen/README.md](tsgen/README.md#typed-javascript)). Native builds and the VM stop at a call.
- `subscript steps(n: int) -> int { .. yield i .. }` is a function that returns the list of what it yields, so its body must end. In an `impl`, `subscript live() -> T` is read as `s.live`, and `subscript nth(i: int) -> T` as `s.nth[i]`. These only read. With arms it can also write and remove: `subscript ball(id: int) -> Ball { inout { yield self.balls[id]; } remove { .. } }` takes `w.ball[3].x = 1`, `bump(&w.ball[3])` and `w.ball[3].remove()`. A subscript can take several indexes, `g[r, c]` and `g.cell[r, c]`. One with no end, such as `subscript fibs() { while true { .. yield a } }`, is not supported.
- `xs[0←]` (or `xs[0↑]`) counts from the end of a list, text or span, so it is the last item, and `xs[i→]` is `xs[i]`. It can be read, written and lent. `xs[i].remove()` takes one item out of a list and returns it, unless the item has a method `remove`.
- A closure called by its name reads the locals around it as they are at the call. A closure kept as a value (stored, returned, or put in a list) holds its own copy of them, so `lina check` refuses a later change to one of them.
- `px` is a pixel with no space of its own. It meets `spx` (screen) and `wpx` (world) in arithmetic and in a typed slot, and the result is in the space that the other side names. Next to `→` or `↓` it takes that direction too; next to `←` or `↑`, write the direction. `spx` and `wpx` never meet.
- `impl Ord for T` decides `<`, `sorted()` and `sorted_by(..)`. The VM refuses `min`, `max` and orders of a tuple or record that holds such a type.
- `impl Arbitrary for T` brings in the pact from `std::arb` with `int::gen(size)` and `float::gen(size)`.
- `let p = &s.balls[i]` in a function names a place: `p.x = 1` changes the ball, and `i` is read once, at the `let`. A plain `let` copies.
- `xs.shuffle()` puts a list in a random order with the draws of `int::random`, so `with Random = Random::seeded(7) { .. }` repeats it.
- `check assoc |a, b, c| (a + b) + c == a + (b + c)` in a pact is a law. Each type that implements the pact gets one check for each law, named `law Add for V: assoc, ..`, which tries the values of its `Arbitrary`, its `samples()`, or values made from its fields. A law that fails shows the values that break it.
- `check a, b` is two checks.
- `std::debug` tells where a call stands: `debug::caller_line(1)!` in a function is the line of the call to it, and `debug::srcfile(0)!` is the text of the file.
- `lina test` goes on after a check that does not hold, and shows what the program printed.

Unit types and glued literal suffixes can group factors, as in `m^3/(kg*s^2)`
and `16.0(m/s)^2`. A dimensional quantity raised with `.pow(k)` or `^ k`
takes a signed integer literal. The power multiplies each dimension exponent
by `k` and yields a plain float when the dimension cancels. See
[`dimensional_math.lina`](examples/dimensional_math.lina).

Use `dec` (also spelled `Decimal`) for exact base-10 arithmetic. A number in
a decimal slot takes its value and scale from the literal, so `let price: dec = 1.10`
keeps two fractional digits. For example, `check price + 2.20 == 3.30` compares the
exact values. A quotient is rounded half to even to 28 significant digits, or to as many as
the longer operand has, so `a * b / b == a` holds for numbers of any length.
In an f-string a decimal with a unit shows both: with `let price: dec<usd/lb> = 1.10usd/lb`, the text `f"{price}"` is `1.10 usd/lb`.

## Compiler tables

`lina meta tables file.lina` prints a `lina.meta.v1` JSON object with declarations,
call edges, effects, annotations, and machine members. Use `--no-solve` to read
declarations without type checking, or `--pages` to include Memex pages when
walking a directory.

```sh
lina meta query fns --where name=step --select file,line --json file.lina
```

## Programs that talk to the system

```sh
lina run lina/examples/wordcount.lina -- README.md   # arguments after -- reach sys::args()
```

`print`, `sys::args`, `sys::stdin`, `sys::exit`, `fs::read`, `fs::write`, `fs::exists` and `int::random` are available; a function that reaches none of them cannot touch the system.

## Ed25519 signatures

`std::crypto` accepts raw `std::bytes::Bytes` for Ed25519 keys, messages,
and signatures. Derive a public key or sign with a 32-byte seed. Verification
takes a 32-byte public key and a 64-byte signature and returns false on
malformed input or a signature mismatch. See [the RFC vector example](examples/ed25519.lina).

These operations run without capabilities in native AOT and the native
`lina-vm`. The browser VM and `tsgen` do not expose these Blood bindings.
For browser applications, keep the signing key in the host and obtain signatures
through an explicit async host boundary. A host using WebCrypto can import an
Ed25519 private key as PKCS#8 for signing and a raw public key for verification.
WebCrypto does not directly derive a public key from a raw seed, so provision
the public key alongside the private key.

## Libraries and WebAssembly modules

The VM distribution compiles `std::tlv` to Blood once and stages the same
codec for the CLI, static library, and WebAssembly module. From the checkout,
`blood run lina.vm.build.main -- --emit-tlv OUTPUT.blood` writes the codec
without building the distribution. To benchmark the VM adapter, build
`vm.tlv_bench.main` from the distribution's `native/` workspace.

`std::explore` is the one search engine: `machine` blocks, `lina explore` and
the VM all run it. `lina/explore/engine.blood` is its Blood form. After a
change to `lina/std/explore.lina`, write it again with
`blood run lina.vm.build.main -- --emit-explore lina/explore/engine.blood`;
a test in `lina/vm/build` fails while the two differ.

A function marked `@export("name")` is callable from C or JavaScript, and an `extern service` block names functions the host supplies:

```sh
lina build lina/examples/columns.lina --emit staticlib -o libcolumns.a
lina build lina/examples/columns.lina --target wasm32-unknown-unknown --emit cdylib -o columns.wasm   # about 4 KB
```

## Queries that follow an edit

`query delta` makes a query that keeps its own result up to date. Push the change of the
input and get back the change of the result. One edited line of a 50,000-line file costs one
line, not 50,000:

```lina
use std::zset;

struct Line { id: int, text: str }
struct Card { id: int, kind: str, text: str }

fn cards() -> zset::View<zset::ZSet<Line>, Card> {
    query delta lines: Line {
        filter !text.is_empty()
        derive kind = kind_of(text)
        select Card { id, kind, text }
    }
}

let lines: zset::Table<int, Line> = zset::table()      // the current rows, by id
let shown: {int: Card} = {:}
let view = cards()

let change = view.step(zset::edit(&lines, 7, Line { id: 7, text: "// né" }))
zset::patch(&shown, change, |c| c.id)
```

A change is a `ZSet`: rows with integer weights, where 1 adds a row and -1 takes one away.
An edit is the old row at -1 and the new row at 1.

| Clause | Result |
|---|---|
| `query delta a: Row, b: Other { .. }` | a `View` of `ZSet<Row>`, or of a tuple with one `ZSet` for each input |
| `filter cond` | the rows for which `cond` holds |
| `derive x = expr`, `derive { x = .., y = .. }` | more columns for the clauses after it |
| `select a, b = expr` | a tuple of the columns; one column gives the bare value |
| `select Row { a, b = expr }` | a struct |
| `join b (key == other_key && ..)` | pairs with equal keys; a column of the right side is `b.name` |
| `distinct` | each row once |
| `group key { aggregate { n = count(), t = sum(x) } }` | a tuple of the key and its aggregates; `min` and `max` too |
| `aggregate { t = sum(x) }` | one row for the whole collection |

A bare name is a column of the row, and `$name` is a variable outside the query, as in
`query { }`. A query that ends in `derive` or `join` needs a `select`. Rows are looked up by
their contents, so they cannot hold floats, and there is no `mean`: keep `sum` and `count`.
`sort` and `take` have no meaning for a change; sort the rows you keep.

The clauses are functions of `std::zset`, which also has the plain operators (`add`, `neg`,
`map`, `join`, `group_reduce`, `integrate`, `differentiate` ..) for other views. It is written
in Lina′ and gives the same result in a native build, the VM, WebAssembly and `tsgen` output.
`lina/examples/query_delta.lina` checks every clause against the same query on the whole
input, and `lina/bench/zset_cards_time.lina` measures one edit in a 50,000-line file.

Joins that follow one another are joined at once (`zset::then_joined`), and the order they
run in is picked from the rows the tables hold, again when the sizes change: a small table
is read first wherever the query names it. No pairs of rows are kept between steps. In
`lina/bench/zset_joins.lina` three joins are written from the largest table down; loading
20,000 rows takes 76 ms where the joins in the written order take 694 ms, and an edited row
18 us where it took 82 us. `lina core FILE` prints each run of joins as a net of tables with
its links and the plan for tables of one size. The planner is `std::tensor_geometry`.

## Text diffs and merges

```lina
use std::diff;

print(diff::unified(old, new, "a/notes.txt", "b/notes.txt"))      // a patch with 3 lines around each change
for e in diff::diff_lines(old, new) { print(f"{e.op} {e.a_start} {e.a_len}") }

let m = diff::merge3(base, ours, theirs)
let text = diff::merged_text(m) ?? diff::conflict_text(m)         // or read `m.parts`: `Text` and `Clash`
```

`merge3` merges by line as `git merge-file` does. Different changes that touch are a conflict,
which holds the lines of all three texts. The kit is plain Lina′, so a native build, the VM,
WebAssembly and `tsgen` output give the same edits. `lina/examples/diff_laws.lina` checks its
laws, and `lina/bench/diff_lines.lina` times it on 5,000 and 20,000 lines.

## CSV, XML, HTML and URLs

```lina
use std::csv;
use std::html;
use std::url;
use std::xml;

let rows = csv::parse_records("id,name\n7,\"Zoë, K\"\n") catch |e| { print(e.message); [] }
print(csv::format_rows([["a", "b, c"]], ";"))

let doc = xml::parse(answer)?                                     // tags, namespaces, CDATA, comments
for e in xml::find_all(doc, "href", "DAV:") { print(xml::text_content(e)) }

let page = html::parse_fragment("<ul><li>One<li>Two &amp; three</ul>")   // never fails
for e in html::find_all(page, "li") { print(html::text_content(e)) }
print(html::escape("<b> & \"c\"") + html::unescape("caf&eacute; &#x1F600;"))

let u = url::parse("http://localhost:3000/a?q=caf%C3%A9")?
if url::is_loopback(u) { print(url::decode_query(u.query ?? "")?) }
print("/search?" + url::encode_query([("q", "a b")]))
```

`csv`, `xml` and `url` refuse a text that is cut off or not well formed. The error is a struct
(`CsvError` and `XmlError` have `line` and `col`, `UrlError` has `at`) and its `message` says
the place too. The kits are plain Lina′ with one answer in a native build, the VM, WebAssembly
and `tsgen` output, where `catch |e|` reads the same fields. The laws are in
`lina/examples/{csv,html,url,xml}_laws.lina`.

## Raw bytes, sockets, children and host failures

```lina
use std::crypto;
use std::process;
use std::ws;

let raw = Path::new("in.bin").read_bytes()?                       // also write_bytes, fs::read_bytes
let mac = crypto::hmac_sha256_bytes(key, raw)                     // Bytes in, 32 Bytes out
print(raw.to_base64() + mac.to_hex())                             // bytes::from_base64 and from_hex go back

ws::send_bytes(conn, raw)?
match ws::recv_frame(conn, 5000)? ?? ws::WsFrame::Text("") {      // null is a timeout
    ws::WsFrame::Text(text) => print(text),
    ws::WsFrame::Binary(data) => print(f"{data.len()} bytes"),
    ws::WsFrame::Closed { code, reason } => print(f"closed {code} {reason}"),
}

let opts = process::SpawnOpts::new().streams(stdout: process::Stdio::Bytes)
let child = process::spawn("cat", ["in.bin"], opts)?
child.signal(process::Signal::Term)?
```

`std::bytes` holds the one base64 and hex codec that the kits share. `SqlValue` and `DdbValue`
have `from_bytes` and `as_bytes` for a blob, and `proto::decode_bytes` reads a message from
`Bytes`. The forms that take text (`.stdout("pipe")`, `child.kill("SIGTERM")`, `ws::recv`) do the
same work; `sys::platform()` is `sys::os()` as an enum.

A failing file, HTTP or database call gives `fs::IoError`, `http::HttpError`, `SqlError` or
`DdbError`. The host reports which kind of failure it was, so the variant does not depend on the
words of the message.

## Schedules, event streams, fuzzy search, deflate and PNG

```lina
use std::archive;
use std::cron;
use std::fuzzy;
use std::image;
use std::sse;

let c = cron::parse("*/15 9-17 * * MON-FRI")?
print(f"{cron::upcoming(c, Moment::now().secs, 5, "Europe/Berlin")?}")   // the next five, in Unix seconds

let p = sse::parser()
for e in sse::feed(&p, chunk)? { print(f"{e.event} {e.id}: {e.data}") }   // chunks cut anywhere
print(f"{p.last_id} {p.retry ?? 3000}")                                   // to connect again

for r in fuzzy::rank("gtf", names, 20) { print(f"{r.score} {names[r.index]} {r.positions}") }

let body = archive::inflate(entry, 1000000)?                          // at most 1,000,000 bytes
let img = image::decode_png(file)?                                    // img.pixels has red, green, blue, alpha
```

`cron`, `sse` and `fuzzy` are plain Lina′. `archive::inflate` and `image::decode_png` are the
decoders of `std.compress` and `pkg/image`, and `tsgen` puts decoders in JavaScript in their place;
zones in `tsgen` output come from `Intl`. The other functions of `archive` and `image` need a
native build or the VM, and `tsgen` refuses a module that names one. The errors are structs with a
`message`: `CronError` has the `field` and `at`, `SseError` the `limit`, and `ArchiveError` and
`ImageError` a `fault` (`Malformed`, `Truncated` or `Unsupported`, `TooLarge`). The laws are in
`lina/examples/{cron,sse,fuzzy,inflate,image}_laws.lina`.

## Values that are used once

A value of a `@linear` struct is used by exactly one call on every path. `lina check` refuses an
`if` or `match` that uses it in one branch only, a path that uses it twice, a loop that uses one
from outside the loop, and a `return` or `raise` that still holds one which another path uses. It
does not follow the way out of a `?`, and a value inside a list is not tracked.

## Warnings

`lina check` also warns about code that is correct but costly or unclear, and names the lint in
brackets. `silent_absolve` marks an `absolve` handler whose body is empty or a constant, and
`silent_catch` the same in `.catch(..)`: the error is lost and the failure looks like an
ordinary value. `cyclic_join` marks joins whose keys close a cycle, such as the three tables of
a triangle: joined one table after another, a step can hold n^2 rows of tables with n rows
where the result holds at most n^1.5. A key whose type has few values, such as
`int where 0 <= it <= 99`, bounds the step and the warning goes. Allow one line with a reason of at least 10 characters, or a whole file in its
first comment:

```lina
let n = count(path) absolve |_| 0    //# allow(silent_absolve): a missing file counts as zero

//# allow: silent_absolve loop_call
```

The comment covers its own line, or the next line of code when it stands alone.

## How fast is the result

`blood run lina.tools.bench.main` builds the eight programs in `lina/bench/` that have a hand-written Blood twin, and the twin of each, in release mode and prints time, ratio, allocations and binary size. Six of the eight are within 1.3x of the twin; the table names the two that are not and why. `tensor_rank` is the newest: the rank of a matrix at three primes by `std::tensor_geometry`, at 1.17x.

## Programs with a window

A program whose model implements `ui::Face` and ends with `ui::run(title, model)` is a desktop app and a web page from the same file (`lina/examples/ui/` has nine, including all 7GUIs and a to-do list):

```sh
lina test app.lina                              # the checks click, type, choose, drag and hover without a window
lina sheet app.lina -o sheet                    # renders every scenario x 390/768/1440 x light/dark into sheet/index.html
lina sheet --font 5x7 --scale 1 app.lina        # the fast bitmap look at 1x; --font legible (default) or dotmatrix, --scale 1|2|3
lina explore app.lina --depth 6 --budget 500    # explores reachable states and shrinks any failure onto a trace sheet
lina build app.lina -o app                      # native binary, about 1.5 MB
lina build app.lina --target web -o site        # site/ holds surface.wasm, the host scripts and index.html
lina build app.lina --target web -o site --watch  # rebuild on save (about 2 s); reloads and keeps model state when its type is unchanged
```

Optional window arguments use the same named form as widgets: `ui::run(title, model, width = 640.0, height = 480.0, theme = ui::light)` (and `ui::run_ticking` takes the same options after `on_tick`; `theme` is a `ui::Theme`: `ui::dark` or `ui::light`). Declare named starting states for contact sheets and the explorer with top-level `ui::scenario("empty", model)` and model predicates with `ui::invariant("name", |m| ...)`; `check` lines can assert `ui::frame_ok(model)`, `ui::contrast_ok(model)`, `ui::layout_ok(model)`, `ui::overlays_ok(model)`, `ui::clicks_ok(model)`, and `ui::frame_issues(model)`. A journey is its states: declare each state a person passes through (start, typing, filled, an error, done) as its own `ui::scenario`, built with the same `ui::click` and `ui::type_text` the checks use, and the sheet shows the whole path. Widgets include `text` (with optional `color`, `bg`), `heading`, `hint` (one muted line that says what to do next or why something is empty or off), `button`, `primary_button` (the one main action of a screen), `danger_button` (an action that destroys something), `item`, `input` (with optional `placeholder`, `disabled`, `invalid`), `checkbox` (with optional `muted`), `choice`, `slider` (with optional `disabled`, `detail`), `progress`, `canvas` + `circle`, `grid`, `popover`, `row`, `vstack`, `spacer`, and `divider`. A field, slider or choice that sits in a column shows its label above it; under 480 points wide controls grow to 40 to 44 points tall; content is centred and at most 720 points wide. Serve `site/` with any static file server and open `index.html`. The first program with a window copies the UI toolkit (about 8 MB) into `~/.cache/lina/<key>/ws-ui`, beside the workspace of every other program (`ws`). `<key>` names the `lina` in use (`rev-<revision>` for a drop-in folder, `dev-<hash>` for a checkout), so two versions of `lina` never load each other's generated packages; a version in which nothing was built for three days is removed when a new one first builds. Set `LINA_OUT` to put both workspaces elsewhere.

## In an editor

`lina lsp` is a language server on stdin and stdout: diagnostics as you type (under 1 ms for a 150-line file), hover (types with their units, signatures), inlay hints (the inferred type after a `let` or loop variable written without one, such as `: m/s`), go to definition, document symbols, and completion after `.` and `::`. It never runs `blood`, so it answers while a test run is in progress. Point any LSP client at the command `lina lsp` for files ending in `.lina`.

## When something traps

A run-time trap inside a function (an index past the end, a failed `where`, division by zero) is reported at the `.lina` line and column, and a failed `check` shows its line and source.
