# Lina′ pickup — state of the fork as of 2026-12-28

Read this whole file before doing anything. It is the handoff for a fresh
harness picking up the Lina′ lane.

## Mission

**Ditch Rust.** Lina is Blood plus extensions — "Lina prime" (`~Lina`).
This fork of `anomalyco/blood` IS the Lina compiler from day one: one
pipeline, no second frontend. We keep `drive`/`query`/`store_v2`/`llvm`
and evolve `syntax`/`check`/`own` as Lina Design deltas land. Rust crates
from the real Lina implementation port over bottom-up, tests as oracles.
Self-hosting is free — the compiler is already written in ~Lina.

- Lina (Rust impl of record): `github.com/haydenflinner/lina`, cloned at
  `~/code/lina` @ `35aa1b90`. (`~/code/dsa/mimas` is the same tree older.)
- Design ledger: `~/code/dsa/host/web/lessons/devlog-lina-2026-12-28.lit`
  (friction table `lina_delta0_friction`, bicameral setup, port order).
- Open-work ledger: `~/code/dsa/host/web/lessons/todo.lit`, lane `todo_lina`.

## Repo map

```
~/code/blood         branch lina    (integration + this file)
~/code/blood-port    branch port    (WORKHORSE worktree)
~/code/blood-deltas  branch deltas  (TOOLMAKER worktree)
origin  = github.com/haydenflinner/blood  (ours)
upstream = github.com/anomalyco/blood     (read-only reference; ~700
          commits/day upstream — pin, lift deliberately, never track)
```

Toolchain: `export PATH="$HOME/.blood/bin:$PATH"` → `blood 0.0.26`.
`~/.local/blood/blood` is a stale 0.0.19 — do not use.

**earlyoom:** this box kills builds under memory pressure. `Terminated: 15`
→ check `tail -1 ~/Library/Logs/earlyoom.out.log`, wait for
`pressure: normal`, retry. Serialize heavy `blood build`/`load` work.

## Verified facts (measured here, 2026-12-28)

- `blood check <file>` after a 1-line change: **0.5s wall** (361ms wave,
  150ms access pass). `blood check compiler/` (1.1M lines): **~20s,
  changed or not** — dir scope re-verifies every root; the demand engine
  already knows the changed closure, that's delta #3.
- `blood test`: receipts are content-addressed; unchanged tests replay
  (72ms fully cached). Changed cohort: ~190ms emit + ~25ms run.
- `store_v2` = content-addressed Merkle forest (ContentDigest → 64×64
  radix pages → backing-pack sorted index). Per-item objects, dedupe by
  hash, large files chunk with structural sharing. `Changes` = endpoint
  diff — batched checks are correct-by-construction.
- Workspace members include `"lina/**"` (glob) — `lina/<crate>/` dirs are
  Blood packages named `lina.<crate>` with `package.blood`, `caps: []`.

## Lane 1 — WORKHORSE (branch `port`, `~/code/blood-port`)

Job: plow Rust→Lina′ translation the hard way. Do NOT wait for language
features; write verbose forms (`update_at`/`set_at`, explicit loops, raw
`u64` for `FileId`). Mark genuinely un-Bloodable spots `// lina-delta:` —
the Toolmaker greps for these.

Landed: `lina/shared` — `id, num, literal, interner, location`
(5c7b2e35c) + `fx, weights` (7d9fdcca8) + `units` (e4a15a203).
**32 tests green.** (An empty `lina/parse/package.blood` scaffold was
deleted — it made `blood test lina/` refuse; re-add with real sources.)
Next: finish the `shared` modules `parse` actually reaches (audit
`use shared::` in `~/code/lina/crates/parse/src` — likely `ty`, `dec`,
maybe `diag`), then `lina/parse` module by module (~21k LOC Rust;
transliterate `src/tests/` + `item_kinds/tests.rs` as oracles). Then
`solve` → `compile` → `vm` (vm has ~106 unsafe to redesign — bc.rs codec
+ heap are a design, not a transliteration). Skip: `jit` (cranelift),
`macros` (proc-macro), `natrt`, `bevy`.

Rules: one module per commit (`port(<crate>): <what>`), never commit a
broken tree — `blood check lina/` + `blood test lina/` green every
commit. Zero unsafe, no stubs/sentinels. Don't touch `pkg/sql/` (user's
uncommitted sql.pipe WIP), `compiler/`, `std/`. Don't push.

## Lane 2 — TOOLMAKER (branch `deltas`, `~/code/blood-deltas`)

Job: evolve the compiler so the next port is cheaper; then sweep `lina/*`
rewriting workhorse workaround forms into the new syntax
(`refactor(lina): apply <delta>`). Compiler-quality work: real through
resolve→check→own→eval→emit, tests + `skills/blood/`/`docs/` updates in
the same commit, good diagnostics. One commit per delta (`feat(lina): ...`).

Delta queue:

1. **#1a transparent `type` aliases** — `type IdVec<I,T> = Arena<I,T>`
   bidirectional sugar. IN FLIGHT: wip commit `0f3cb76db` on `deltas`,
   12 files across `syntax/parse/item`, `resolve/items*`, `check/sig/*`,
   `codec/*`, `def`, `ir/sig` — not gated; finish + test + real commit.
2. **#1b nominal one-way alias** — user's design correction (decided
   2026-12-28): `newtype FileId = u64` — `FileId` coerces INTO `u64` for
   free; `u64` introduces ONLY via ceremony (`FileId(x)` or annotation).
   `Vec<FileId>` ≠ `Vec<u64>`. Conceptually a refinement with a trivially
   true `where` — check if existing refinement machinery carries it.
   Prefer a distinct spelling (`newtype`/attr) over `type`-defaults-magic.
3. **#2 `[]` on user types** — trait-driven indexing (investigate how
   `Vec`/`Map` `[]` lowers first).
4. **#3 incremental dir-scope `check`** — `check <dir>` should verify
   only roots whose dep-closure changed (store_v2 endpoint diff), not all
   roots. Correct-by-construction. **Include a `--force` flag that
   re-verifies everything** (today's behavior) for cache-suspicion.
5. #4 remote-cache store backend (seaweedFS-class) — deferred until
   multi-agent/CI duplication is measured.

## WIP you must not clobber

- `pkg/sql/` in `~/code/blood`: user's uncommitted `sql.pipe` feature
  (PRQL-style `sql.pipe"""..."""` interpolator + docs + tests — 7/7 pass).
- Both agents' worktrees may hold uncommitted in-flight work — check
  `git status` there before assuming a lane's state.
