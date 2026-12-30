-- ============================================================================
-- Nina Usage Persistent Store: Append-Only DuckDB Schema (v1)
-- ============================================================================
-- Target runtime: Lina pkg/duckdb (haydenflinner/pkg-duckdb, chief item:926)
-- Storage format: Native DuckDB database file using append-only row groups
--                 (NOT Parquet, NOT whole-file JSON rewrites).
--
-- Schema Notes
-- ------------
-- 1. Persistent path separation:
--    The live DuckDB database (e.g. `usage_store.duckdb`) belongs exclusively
--    in `usage_data_dir()` (`~/Library/Application Support/nina-usage` on
--    macOS, `${XDG_DATA_HOME:-$HOME/.local/share}/nina-usage` on Linux, or
--    `$NINA_USAGE_DATA_DIR`). Rebuildable scan caches remain in `~/.cache`.
--
-- 2. Append-only row groups (no UPDATE/DELETE on historical rows):
--    Every archive refresh appends new rows using DuckDB's native Appender /
--    INSERT path. Historical row groups remain immutable, avoiding write
--    amplification, Parquet compaction churn, and partial-file corruption.
--    Canonical reads use the `v_*` views below, which resolve monotonic-max
--    day/session counts and latest watermarks via window functions.
--
-- 3. Table map and 1:1 JSON archive correspondence:
--    - `claude_archive`: Claude durable archive (`claude_archive_v1.json`):
--        record_kind IN ('day_total', 'day_model', 'session_day_model', 'owner')
--    - `codex_archive`: Codex durable archive (`codex_archive_v1.json`):
--        same normalized append-only shape as `claude_archive`.
--    - `devin_sessions`: Request-level Devin archive rows from
--        `devin_older_sessions_v1.json`, `devin_pretail_sessions_v2.json`,
--        `devin_history_v3.json` (`open_reqs`), and future live DB ingests.
--    - `devin_history`: Closed-day Devin aggregates from
--        `devin_history_v3.json` (exclusive 2026-11-02..2026-12-06 history)
--        and `devin_history_v4.json` (2026-11-24+ history), stored by
--        `slice_kind` ('day_total', 'scope', 'tier', 'model').
--    - `archive_watermarks`: Append-only ingest provenance log (file SHA-256,
--        SQLite row_id watermarks, row signatures, record counts, token sums).
--    - `otel_spans`: OpenTelemetry Trace Data Model + GenAI semantic
--        conventions (`gen_ai.*`), joinable to usage rows via `trace_id`,
--        `span_id`, and `session_id`.
--
-- 4. OpenTelemetry alignment:
--    Token columns follow GenAI conventions (`input_tokens`,
--    `cache_read_tokens`, `cache_creation_tokens`, `output_tokens`), and
--    every usage table carries nullable `trace_id` (32-hex W3C) and `span_id`
--    (16-hex) columns so future OTel emitters can correlate spans directly.
-- ============================================================================

CREATE SEQUENCE IF NOT EXISTS seq_usage_ingest_id START 1;

-- ----------------------------------------------------------------------------
-- 1. claude_archive (append-only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS claude_archive (
    ingest_id             BIGINT NOT NULL DEFAULT nextval('seq_usage_ingest_id'),
    ingested_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    archive_version       INTEGER NOT NULL DEFAULT 1,
    timezone              VARCHAR NOT NULL,
    record_kind           VARCHAR NOT NULL CHECK (
                              record_kind IN ('day_total', 'day_model', 'session_day_model', 'owner')
                          ),
    day                   DATE,
    session_id            VARCHAR,
    in_orca               BOOLEAN,
    project               VARCHAR,
    model                 VARCHAR,
    owner_request_key     VARCHAR,
    owner_session_id      VARCHAR,
    calls                 BIGINT NOT NULL DEFAULT 0 CHECK (calls >= 0),
    input_tokens          BIGINT NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    cache_read_tokens     BIGINT NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
    cache_creation_tokens BIGINT NOT NULL DEFAULT 0 CHECK (cache_creation_tokens >= 0),
    output_tokens         BIGINT NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    total_tokens          BIGINT NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
    has_model_split       BOOLEAN NOT NULL DEFAULT TRUE,
    source                VARCHAR NOT NULL,
    trace_id              VARCHAR,
    span_id               VARCHAR
);

-- ----------------------------------------------------------------------------
-- 2. codex_archive (append-only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS codex_archive (
    ingest_id             BIGINT NOT NULL DEFAULT nextval('seq_usage_ingest_id'),
    ingested_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    archive_version       INTEGER NOT NULL DEFAULT 1,
    timezone              VARCHAR NOT NULL,
    record_kind           VARCHAR NOT NULL CHECK (
                              record_kind IN ('day_total', 'day_model', 'session_day_model', 'owner')
                          ),
    day                   DATE,
    session_id            VARCHAR,
    in_orca               BOOLEAN,
    project               VARCHAR,
    model                 VARCHAR,
    owner_request_key     VARCHAR,
    owner_session_id      VARCHAR,
    calls                 BIGINT NOT NULL DEFAULT 0 CHECK (calls >= 0),
    input_tokens          BIGINT NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    cache_read_tokens     BIGINT NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
    cache_creation_tokens BIGINT NOT NULL DEFAULT 0 CHECK (cache_creation_tokens >= 0),
    output_tokens         BIGINT NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    total_tokens          BIGINT NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
    has_model_split       BOOLEAN NOT NULL DEFAULT TRUE,
    source                VARCHAR NOT NULL,
    trace_id              VARCHAR,
    span_id               VARCHAR
);

-- ----------------------------------------------------------------------------
-- 3. devin_sessions (append-only request-level rows)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS devin_sessions (
    ingest_id                BIGINT NOT NULL DEFAULT nextval('seq_usage_ingest_id'),
    ingested_at              TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    source_archive           VARCHAR NOT NULL,
    session_id               VARCHAR NOT NULL,
    request_id               VARCHAR NOT NULL,
    event_ts_sec             DOUBLE NOT NULL,
    day                      DATE NOT NULL,
    model                    VARCHAR NOT NULL,
    billing_tier             VARCHAR NOT NULL,
    in_orca                  BOOLEAN,
    input_tokens             BIGINT NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    cache_read_tokens        BIGINT NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
    cache_creation_tokens    BIGINT NOT NULL DEFAULT 0 CHECK (cache_creation_tokens >= 0),
    output_tokens            BIGINT NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    total_tokens             BIGINT NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
    session_last_activity_ts BIGINT,
    until_row_id             BIGINT,
    trace_id                 VARCHAR,
    span_id                  VARCHAR
);

-- ----------------------------------------------------------------------------
-- 4. devin_history (append-only closed-day history slices)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS devin_history (
    ingest_id             BIGINT NOT NULL DEFAULT nextval('seq_usage_ingest_id'),
    ingested_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    archive_version       INTEGER NOT NULL CHECK (archive_version >= 1),
    source_archive        VARCHAR NOT NULL,
    day                   DATE NOT NULL,
    slice_kind            VARCHAR NOT NULL CHECK (
                              slice_kind IN ('day_total', 'scope', 'tier', 'model')
                          ),
    slice_key             VARCHAR NOT NULL,
    calls                 BIGINT NOT NULL DEFAULT 0 CHECK (calls >= 0),
    input_tokens          BIGINT NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    cache_read_tokens     BIGINT NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
    cache_creation_tokens BIGINT NOT NULL DEFAULT 0 CHECK (cache_creation_tokens >= 0),
    output_tokens         BIGINT NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    total_tokens          BIGINT NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
    min_row_id            BIGINT,
    high_water_row_id     BIGINT,
    freeze_before_day     DATE,
    trace_id              VARCHAR,
    span_id               VARCHAR
);

-- ----------------------------------------------------------------------------
-- 5. archive_watermarks (append-only ingest provenance and high-water marks)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS archive_watermarks (
    watermark_id          BIGINT NOT NULL DEFAULT nextval('seq_usage_ingest_id'),
    ingested_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    provider              VARCHAR NOT NULL CHECK (
                              provider IN ('claude', 'codex', 'devin', 'antigravity', 'otel')
                          ),
    archive_name          VARCHAR NOT NULL,
    schema_version        INTEGER NOT NULL CHECK (schema_version >= 1),
    source_path           VARCHAR NOT NULL,
    source_inode          BIGINT,
    source_size_bytes     BIGINT NOT NULL CHECK (source_size_bytes >= 0),
    source_sha256         VARCHAR NOT NULL,
    min_row_id            BIGINT,
    high_water_row_id     BIGINT,
    freeze_before_day     DATE,
    first_row_sig         VARCHAR,
    mid_closed_sig        VARCHAR,
    last_closed_sig       VARCHAR,
    record_count          BIGINT NOT NULL CHECK (record_count >= 0),
    total_tokens          BIGINT NOT NULL CHECK (total_tokens >= 0)
);

-- ----------------------------------------------------------------------------
-- 6. otel_spans (append-only OpenTelemetry spans + GenAI semantic attributes)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS otel_spans (
    ingest_id                         BIGINT NOT NULL DEFAULT nextval('seq_usage_ingest_id'),
    ingested_at                       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    trace_id                          VARCHAR NOT NULL,
    span_id                           VARCHAR NOT NULL,
    parent_span_id                    VARCHAR,
    trace_flags                       UTINYINT NOT NULL DEFAULT 1,
    trace_state                       VARCHAR,
    name                              VARCHAR NOT NULL,
    kind                              VARCHAR NOT NULL DEFAULT 'INTERNAL' CHECK (
                                          kind IN ('INTERNAL', 'SERVER', 'CLIENT', 'PRODUCER', 'CONSUMER')
                                      ),
    start_time_unix_nano              BIGINT NOT NULL,
    end_time_unix_nano                BIGINT NOT NULL CHECK (end_time_unix_nano >= start_time_unix_nano),
    duration_ns                       BIGINT GENERATED ALWAYS AS (end_time_unix_nano - start_time_unix_nano) VIRTUAL,
    status_code                       VARCHAR NOT NULL DEFAULT 'UNSET' CHECK (
                                          status_code IN ('UNSET', 'OK', 'ERROR')
                                      ),
    status_message                    VARCHAR,
    service_name                      VARCHAR NOT NULL,
    service_version                   VARCHAR,
    session_id                        VARCHAR,
    gen_ai_system                     VARCHAR,
    gen_ai_request_model              VARCHAR,
    gen_ai_usage_input_tokens         BIGINT CHECK (gen_ai_usage_input_tokens IS NULL OR gen_ai_usage_input_tokens >= 0),
    gen_ai_usage_cache_read_tokens    BIGINT CHECK (gen_ai_usage_cache_read_tokens IS NULL OR gen_ai_usage_cache_read_tokens >= 0),
    gen_ai_usage_cache_creation_tokens BIGINT CHECK (gen_ai_usage_cache_creation_tokens IS NULL OR gen_ai_usage_cache_creation_tokens >= 0),
    gen_ai_usage_output_tokens        BIGINT CHECK (gen_ai_usage_output_tokens IS NULL OR gen_ai_usage_output_tokens >= 0),
    resource_attributes               JSON,
    scope_name                        VARCHAR,
    scope_version                     VARCHAR,
    attributes                        JSON,
    events                            JSON,
    links                             JSON
);

-- ----------------------------------------------------------------------------
-- Canonical read views over append-only row groups (monotonic max / latest)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW v_claude_days_latest AS
SELECT *
FROM claude_archive
WHERE record_kind = 'day_total'
QUALIFY row_number() OVER (
    PARTITION BY day
    ORDER BY total_tokens DESC, output_tokens DESC, has_model_split DESC, ingest_id DESC
) = 1;

CREATE OR REPLACE VIEW v_codex_days_latest AS
SELECT *
FROM codex_archive
WHERE record_kind = 'day_total'
QUALIFY row_number() OVER (
    PARTITION BY day
    ORDER BY total_tokens DESC, output_tokens DESC, has_model_split DESC, ingest_id DESC
) = 1;

CREATE OR REPLACE VIEW v_devin_days_merged AS
SELECT *
FROM devin_history
WHERE slice_kind = 'day_total'
QUALIFY row_number() OVER (
    PARTITION BY day
    ORDER BY total_tokens DESC, calls DESC, archive_version DESC, ingest_id DESC
) = 1;

CREATE OR REPLACE VIEW v_devin_sessions_dedup AS
SELECT *
FROM devin_sessions
QUALIFY row_number() OVER (
    PARTITION BY request_id
    ORDER BY total_tokens DESC, output_tokens DESC, ingest_id DESC
) = 1;

CREATE OR REPLACE VIEW v_archive_watermarks_latest AS
SELECT *
FROM archive_watermarks
QUALIFY row_number() OVER (
    PARTITION BY provider, archive_name
    ORDER BY watermark_id DESC
) = 1;
