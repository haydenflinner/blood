# Parse-only web emitter

Build with `blood build lina.tsgen.main -o /tmp/tsgen`. The only package
dependency is `lina.syntax`. Run the binary directly from a web checkout.
Use a scratch output tree with the same relative import paths as the app.

```sh
export TSGEN_BIN=/tmp/tsgen
mkdir -p /tmp/web/src /tmp/web/test
"$TSGEN_BIN" memex/cargofresh.lina /tmp/web/src/cargofresh.gen.ts
"$TSGEN_BIN" --tests-only checks/cargofresh.test.lina /tmp/web/test/cargofresh.gen.test.ts
"$TSGEN_BIN" --store memex/message-end.svelte.lina /tmp/web/src/message-end.gen.svelte.ts
"$TSGEN_BIN" --check memex/cargofresh.lina /tmp/web/src/cargofresh.gen.ts
```

The prototype emits JavaScript modules in the JS subset of TypeScript.
`--tests PATH` adds a standalone suite for a module's own checks.
`--tests-only` writes only the suite. Suites use Node strict assertions,
compare top-level equality checks by value and keep imported dependencies.
`--store` requires a `.svelte.ts` destination for Svelte rune calls.
Use `--check` for a read-only freshness comparison against this emitter.

An unsupported form or syntax error reports the input and byte offset before
publishing either output. Exit codes are 0 for success, 1 for stale or refused
input and 2 for usage errors. Emission creates missing output directories.
Each check is registered with `node:test` so TAP reports individual results.

## Scope

Type annotations and type-only declarations are erased. Callers must supply
the imported modules, globals and runtime APIs. Use Node or Svelte to verify
the generated code. Parsing cannot prove method dispatch, resolve type-based
field aliases, enforce Lina numeric semantics or validate strict TypeScript.
The emitter supports a subset of JS helpers and attributes, functions,
records, loops and checks. Full components, class generation, project sync
and freshness against a different generator are outside this prototype.
Keep using the project generator for a full app build.
