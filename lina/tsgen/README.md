# Parse-only web emitter

Build with `blood build lina.tsgen.main -o /tmp/tsgen`. The emitter reads
the Lina syntax tree and uses `lina.load` for import paths. It runs without
the checker, solver or VM. Use trusted inputs and a scratch output tree
with the same relative import paths and dependencies as the application.

```sh
export TSGEN_BIN=/tmp/tsgen
# From host/web
"$TSGEN_BIN" memex/cargofresh.lina /tmp/web/src/cargofresh.gen.ts
"$TSGEN_BIN" --tests-only checks/cargofresh.test.lina /tmp/web/test/cargofresh.gen.test.ts
"$TSGEN_BIN" --store memex/message-end.svelte.lina /tmp/web/src/message-end.gen.svelte.ts
"$TSGEN_BIN" --svelte components/FlightPill.lina /tmp/web/src/FlightPill.gen.svelte
"$TSGEN_BIN" --check memex/cargofresh.lina /tmp/web/src/cargofresh.gen.ts
```

A `.ts` destination keeps type annotations, generic records, classes and
enum unions. JS destinations omit type declarations. `--tests PATH` adds
a companion suite importing the generated module when the input has
checks. `--tests-only` emits a standalone Node suite. Each top-level
check is a separate test. `--store` requires a `.svelte.ts` destination.
`--check` compares existing output with this emitter's current bytes.

## Project jobs

Run `"$TSGEN_BIN" sync` from a scratch project root containing
`host/web/{memex,rules,stores,components,checks}`. Discovery skips missing
directories and the JS globals declaration. It writes generated modules
and shims under `host/web/src` and tests under `host/web/test`.
A source comment `// tsgen-shim: none` suppresses a shim. The emitter
refuses to replace a shim it does not own. `check-all` compares outputs
without writing them. Neither mode prunes obsolete files.

For explicit jobs use `--batch-file PATH [--batch-report PATH]`. The
manifest has LF endings, a version line, tab-separated jobs and a count.
The last field of each job holds the optional companion suite path.
Keep the trailing tab when that field is empty.

```text
tsgen-batch-v1
JOB	rule	0	rules/plus.lina	src/plus.gen.ts	test/plus.gen.test.ts
END	1
```

Modes are `rule`, `tests-only`, `store` and `svelte`. The third field
selects writing (`0`) or checking (`1`). The optional JSONL report has one
entry per job and a summary. Independent jobs continue after a refusal.
Exit codes are 0 for success, 1 for stale or refused inputs and 2 for
usage or job I/O errors.

## Limits

Successful emission does not guarantee that imports resolve, strict
TypeScript accepts the project or a browser can execute the result.
Type selection uses annotations and syntax, so overloaded calls,
object versus dictionary literals, aliasing and custom methods still
need verification. JS numbers lose precision outside the safe integer
range. Some TS-only helpers erase their type arguments. Run strict
`tsc --noEmit`, the Node suites and the Svelte compiler before using
output. Keep the existing project generator for full application builds.
