# duckdb

DuckDB embedded columnar database for Blood (`namespace duckdb`), backed by the native
`libduckdb` C library through a narrow trusted C11 shim (`duckdb_shim.c` +
`duckdb.Sys`). This is the columnar twin of `pkg/bsqlite`, meant for append-friendly
recording data: usage archives, OpenTelemetry spans, and other high-volume tables where
row-group appends beat page rewriting.

## API surface

- `duckdb.Database` — `open(path)`, `open_read_only(path)`, `memory()`; `exec` for
  DDL/DML scripts (returns rows changed), `query` → `sql.Rows`, `exec_rows`, typed
  `Error` variants mapped from `duckdb_error_type`, `close(move db)`.
- `duckdb.Database.query_as<T: sql.Row>` / `query_one_as` / `query_opt_as` — decode rows
  into `@derive(sql.Row)` structs by column name, same contract as `sql.query_as`.
- `duckdb.Statement` — `Database.prepare`, typed `bind_*` (null, bool, int, uint, float,
  text, blob, timestamp µs, date days, time µs, interval) or `bind_all([sql.Val])`,
  `query`, `exec`, `param_count`, `param_type`, `finish`.
- `duckdb.Appender` — the `duckdb_appender_*` fast bulk path: `begin_row`, `append_*`,
  `end_row`, `row([sql.Val])`, `flush`, `close`. Call `add_column` in row order
  before writing to select a subset of the table's columns. DuckDB supplies omitted
  defaults, including sequence values and timestamps, and computes generated columns.
- Transactions — `Database.begin` / `begin_read_only` / `commit` / `rollback`.

All handles are `linear` structs; they must be consumed by `close`/`finish`, so native
objects always get released.

## Native dependency

- macOS (Homebrew): `brew install duckdb` → `/opt/homebrew/include/duckdb.h`,
  `/opt/homebrew/lib/libduckdb.dylib` (rpath'd by `package.blood`).
- Linux: `libduckdb.so` + `duckdb.h` under `/usr/local` (or `/usr`). On NixOS provide
  `duckdb` from `nixpkgs` to the link environment; `ld` must find `libduckdb.so` and
  the runtime loader must find it (`LD_LIBRARY_PATH` or an rpath under
  `/usr/lib`/`/usr/local/lib` — the only system rpaths Blood allows).
- Tested against DuckDB 2.0.1; requires the stable DuckDB C API surface used by
  `duckdb_shim.c` (the `duckdb_value_*` helpers, `duckdb_appender_*`,
  `duckdb_extract_statements`, `duckdb_error_data`).

## Value mapping

Result cells come back as `sql.Val`: integers → `Int`, `FLOAT`/`DOUBLE`/`DECIMAL` →
`Real`, `VARCHAR`/nested/UUID/enum/etc → `Text`, `BLOB` → `Bytes`,
`TIMESTAMP*` → `Int` microseconds since epoch, `DATE` → `Int` days since epoch,
`TIME*` → `Int` microseconds since midnight, `INTERVAL` → `Text`, oversized
`UBIGINT`/`UHUGEINT` → `Text`.
