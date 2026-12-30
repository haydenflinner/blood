/*
 * blood_duckdb_* — narrow C11 ABI between Blood and the DuckDB C API (libduckdb).
 *
 * Trust boundary: this shim executes inside the host process with full privileges and
 * trusts the caller to pass live, correctly-sized buffers. Blood callers reach it only
 * through the `priv fn` surface of `pkg/duckdb`'s `extern service Sys`.
 *
 * Conventions:
 * - Every opaque DuckDB object (database, connection, prepared statement, result,
 *   appender) crosses the boundary boxed as `uint64_t` (a `duckdb_result` is heap
 *   allocated here so its layout stays private to this file).
 * - Functions returning `int32_t` yield 0 on success, 1 when DuckDB reported an
 *   error, and 2 on API misuse (null handle, out-of-range index, bad size).
 * - Text fetchers copy a prefix into a caller buffer and return the full byte
 *   length (excluding any NUL), so a caller can size a buffer and call again.
 *   They return 0 when there is no text. `duckdb_string`/`duckdb_blob` payloads
 *   may contain interior NUL bytes, so lengths are always explicit.
 */

#include <duckdb.h>

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static uint64_t bdb_copy_str(const char *s, uint8_t *buf, uint64_t cap) {
    if (s == NULL) {
        return 0;
    }
    uint64_t n = (uint64_t)strlen(s);
    if (buf != NULL && cap > 0) {
        uint64_t m = n < cap ? n : cap;
        memcpy(buf, s, m);
    }
    return n;
}

static uint64_t bdb_copy_bytes(const void *data, uint64_t n, uint8_t *buf, uint64_t cap) {
    if (data == NULL) {
        return 0;
    }
    if (buf != NULL && cap > 0) {
        uint64_t m = n < cap ? n : cap;
        memcpy(buf, data, m);
    }
    return n;
}

static char *bdb_zstr(const uint8_t *s, uint64_t len) {
    char *out = (char *)malloc((size_t)len + 1u);
    if (out == NULL) {
        return NULL;
    }
    if (len > 0) {
        memcpy(out, s, (size_t)len);
    }
    out[len] = '\0';
    return out;
}

/* --- handles --- */

int64_t blood_duckdb_open(const uint8_t *path, uint64_t path_len, int32_t read_only,
                          uint8_t *err, uint64_t err_cap, uint64_t *out_db) {
    if (out_db == NULL) {
        return 0;
    }
    *out_db = 0;
    if (path_len == 0) {
        return bdb_copy_str("duckdb: empty path", err, err_cap);
    }
    char *zpath = bdb_zstr(path, path_len);
    if (zpath == NULL) {
        return bdb_copy_str("duckdb: out of memory", err, err_cap);
    }
    uint64_t needed = 0;
    if (read_only) {
        duckdb_config config = NULL;
        if (duckdb_create_config(&config) == DuckDBError) {
            free(zpath);
            return bdb_copy_str("duckdb: could not create config", err, err_cap);
        }
        duckdb_state cfg_state = duckdb_set_config(config, "access_mode", "read_only");
        duckdb_database db = NULL;
        char *open_err = NULL;
        duckdb_state st = DuckDBError;
        if (cfg_state == DuckDBSuccess) {
            st = duckdb_open_ext(zpath, &db, config, &open_err);
        }
        duckdb_destroy_config(&config);
        if (st == DuckDBError || db == NULL) {
            needed = bdb_copy_str(open_err != NULL ? open_err : "duckdb: open failed", err, err_cap);
            if (open_err != NULL) {
                duckdb_free(open_err);
            }
            if (db != NULL) {
                duckdb_close(&db);
            }
        } else {
            *out_db = (uint64_t)db;
        }
    } else {
        duckdb_database db = NULL;
        if (duckdb_open(zpath, &db) == DuckDBError || db == NULL) {
            needed = bdb_copy_str("duckdb: open failed", err, err_cap);
            if (db != NULL) {
                duckdb_close(&db);
            }
        } else {
            *out_db = (uint64_t)db;
        }
    }
    free(zpath);
    return (int64_t)needed;
}

void blood_duckdb_close(uint64_t db) {
    if (db == 0) {
        return;
    }
    duckdb_database handle = (duckdb_database)db;
    duckdb_close(&handle);
}

int32_t blood_duckdb_connect(uint64_t db, uint64_t *out_conn) {
    if (db == 0 || out_conn == NULL) {
        return 2;
    }
    *out_conn = 0;
    duckdb_connection conn = NULL;
    if (duckdb_connect((duckdb_database)db, &conn) == DuckDBError || conn == NULL) {
        return 1;
    }
    *out_conn = (uint64_t)conn;
    return 0;
}

void blood_duckdb_disconnect(uint64_t conn) {
    if (conn == 0) {
        return;
    }
    duckdb_connection handle = (duckdb_connection)conn;
    duckdb_disconnect(&handle);
}

uint64_t blood_duckdb_library_version(uint8_t *buf, uint64_t cap) {
    return bdb_copy_str(duckdb_library_version(), buf, cap);
}

/* --- result --- */

int32_t blood_duckdb_query(uint64_t conn, const uint8_t *sql, uint64_t sql_len, uint64_t *out_res) {
    if (conn == 0 || sql == NULL || out_res == NULL) {
        return 2;
    }
    *out_res = 0;
    char *zsql = bdb_zstr(sql, sql_len);
    if (zsql == NULL) {
        return 1;
    }
    duckdb_result *res = (duckdb_result *)malloc(sizeof(duckdb_result));
    if (res == NULL) {
        free(zsql);
        return 1;
    }
    memset(res, 0, sizeof(*res));
    duckdb_state st = duckdb_query((duckdb_connection)conn, zsql, res);
    free(zsql);
    *out_res = (uint64_t)res;
    return st == DuckDBError ? 1 : 0;
}

int64_t blood_duckdb_exec(uint64_t conn, const uint8_t *sql, uint64_t sql_len,
                          uint8_t *err, uint64_t err_cap, int32_t *err_type, uint64_t *err_needed) {
    if (err_type != NULL) {
        *err_type = 0;
    }
    if (err_needed != NULL) {
        *err_needed = 0;
    }
    if (conn == 0 || sql == NULL) {
        if (err != NULL && err_cap > 0) {
            uint64_t n = bdb_copy_str("duckdb: null connection or sql", err, err_cap);
            if (err_needed != NULL) {
                *err_needed = n;
            }
        }
        return -2;
    }
    char *zsql = bdb_zstr(sql, sql_len);
    if (zsql == NULL) {
        if (err_needed != NULL) {
            *err_needed = bdb_copy_str("duckdb: out of memory", err, err_cap);
        }
        return -1;
    }
    duckdb_extracted_statements extracted = NULL;
    idx_t count = duckdb_extract_statements((duckdb_connection)conn, zsql, &extracted);
    free(zsql);
    if (extracted == NULL) {
        if (err_needed != NULL) {
            *err_needed = bdb_copy_str("duckdb: extract failed", err, err_cap);
        }
        if (err_type != NULL) {
            *err_type = 14; /* DUCKDB_ERROR_TYPE_PARSER: extraction is the parse step */
        }
        return -1;
    }
    if (count == 0) {
        const char *why = duckdb_extract_statements_error(extracted);
        if (err_needed != NULL) {
            *err_needed = bdb_copy_str(why != NULL ? why : "duckdb: no statements", err, err_cap);
        }
        if (err_type != NULL) {
            *err_type = 14; /* DUCKDB_ERROR_TYPE_PARSER */
        }
        duckdb_destroy_extracted(&extracted);
        return -1;
    }
    int64_t changed = 0;
    for (idx_t i = 0; i < count; i++) {
        duckdb_prepared_statement stmt = NULL;
        if (duckdb_prepare_extracted_statement((duckdb_connection)conn, extracted, i, &stmt) == DuckDBError) {
            const char *why = stmt != NULL ? duckdb_prepare_error(stmt) : "duckdb: prepare failed";
            if (err_needed != NULL) {
                *err_needed = bdb_copy_str(why != NULL ? why : "duckdb: prepare failed", err, err_cap);
            }
            if (stmt != NULL) {
                duckdb_destroy_prepare(&stmt);
            }
            duckdb_destroy_extracted(&extracted);
            return -1;
        }
        duckdb_result res;
        memset(&res, 0, sizeof(res));
        if (duckdb_execute_prepared(stmt, &res) == DuckDBError) {
            const char *why = duckdb_result_error(&res);
            if (err_needed != NULL) {
                *err_needed = bdb_copy_str(why != NULL ? why : "duckdb: execute failed", err, err_cap);
            }
            if (err_type != NULL) {
                *err_type = (int32_t)duckdb_result_error_type(&res);
            }
            duckdb_destroy_result(&res);
            duckdb_destroy_prepare(&stmt);
            duckdb_destroy_extracted(&extracted);
            return -1;
        }
        changed += (int64_t)duckdb_rows_changed(&res);
        duckdb_destroy_result(&res);
        duckdb_destroy_prepare(&stmt);
    }
    duckdb_destroy_extracted(&extracted);
    return changed;
}

void blood_duckdb_result_destroy(uint64_t res) {
    if (res == 0) {
        return;
    }
    duckdb_result *r = (duckdb_result *)res;
    duckdb_destroy_result(r);
    free(r);
}

uint64_t blood_duckdb_column_count(uint64_t res) {
    if (res == 0) {
        return 0;
    }
    return (uint64_t)duckdb_column_count((duckdb_result *)res);
}

uint64_t blood_duckdb_row_count(uint64_t res) {
    if (res == 0) {
        return 0;
    }
    return (uint64_t)duckdb_row_count((duckdb_result *)res);
}

uint64_t blood_duckdb_rows_changed(uint64_t res) {
    if (res == 0) {
        return 0;
    }
    return (uint64_t)duckdb_rows_changed((duckdb_result *)res);
}

int32_t blood_duckdb_column_type(uint64_t res, uint64_t col) {
    if (res == 0) {
        return 0;
    }
    return (int32_t)duckdb_column_type((duckdb_result *)res, (idx_t)col);
}

int32_t blood_duckdb_result_error_type(uint64_t res) {
    if (res == 0) {
        return 0;
    }
    return (int32_t)duckdb_result_error_type((duckdb_result *)res);
}

uint64_t blood_duckdb_result_error(uint64_t res, uint8_t *buf, uint64_t cap) {
    if (res == 0) {
        return 0;
    }
    return bdb_copy_str(duckdb_result_error((duckdb_result *)res), buf, cap);
}

uint64_t blood_duckdb_column_name(uint64_t res, uint64_t col, uint8_t *buf, uint64_t cap) {
    if (res == 0) {
        return 0;
    }
    return bdb_copy_str(duckdb_column_name((duckdb_result *)res, (idx_t)col), buf, cap);
}

/* --- result values --- */

int32_t blood_duckdb_value_is_null(uint64_t res, uint64_t col, uint64_t row) {
    if (res == 0) {
        return 1;
    }
    return duckdb_value_is_null((duckdb_result *)res, (idx_t)col, (idx_t)row) ? 1 : 0;
}

int32_t blood_duckdb_value_bool(uint64_t res, uint64_t col, uint64_t row) {
    if (res == 0) {
        return 0;
    }
    return duckdb_value_boolean((duckdb_result *)res, (idx_t)col, (idx_t)row) ? 1 : 0;
}

int64_t blood_duckdb_value_int64(uint64_t res, uint64_t col, uint64_t row) {
    if (res == 0) {
        return 0;
    }
    return (int64_t)duckdb_value_int64((duckdb_result *)res, (idx_t)col, (idx_t)row);
}

uint64_t blood_duckdb_value_uint64(uint64_t res, uint64_t col, uint64_t row) {
    if (res == 0) {
        return 0;
    }
    return (uint64_t)duckdb_value_uint64((duckdb_result *)res, (idx_t)col, (idx_t)row);
}

double blood_duckdb_value_double(uint64_t res, uint64_t col, uint64_t row) {
    if (res == 0) {
        return 0.0;
    }
    return duckdb_value_double((duckdb_result *)res, (idx_t)col, (idx_t)row);
}

uint64_t blood_duckdb_value_text(uint64_t res, uint64_t col, uint64_t row, uint8_t *buf, uint64_t cap) {
    if (res == 0) {
        return 0;
    }
    duckdb_string s = duckdb_value_string((duckdb_result *)res, (idx_t)col, (idx_t)row);
    uint64_t n = bdb_copy_bytes(s.data, (uint64_t)s.size, buf, cap);
    if (s.data != NULL) {
        duckdb_free(s.data);
    }
    return n;
}

uint64_t blood_duckdb_value_blob(uint64_t res, uint64_t col, uint64_t row, uint8_t *buf, uint64_t cap) {
    if (res == 0) {
        return 0;
    }
    duckdb_blob b = duckdb_value_blob((duckdb_result *)res, (idx_t)col, (idx_t)row);
    uint64_t n = bdb_copy_bytes(b.data, (uint64_t)b.size, buf, cap);
    if (b.data != NULL) {
        duckdb_free(b.data);
    }
    return n;
}

int64_t blood_duckdb_value_timestamp_micros(uint64_t res, uint64_t col, uint64_t row) {
    if (res == 0) {
        return 0;
    }
    return duckdb_value_timestamp((duckdb_result *)res, (idx_t)col, (idx_t)row).micros;
}

int32_t blood_duckdb_value_date_days(uint64_t res, uint64_t col, uint64_t row) {
    if (res == 0) {
        return 0;
    }
    return duckdb_value_date((duckdb_result *)res, (idx_t)col, (idx_t)row).days;
}

int64_t blood_duckdb_value_time_micros(uint64_t res, uint64_t col, uint64_t row) {
    if (res == 0) {
        return 0;
    }
    return duckdb_value_time((duckdb_result *)res, (idx_t)col, (idx_t)row).micros;
}

void blood_duckdb_value_interval(uint64_t res, uint64_t col, uint64_t row,
                                 int32_t *months, int32_t *days, int64_t *micros) {
    if (months == NULL || days == NULL || micros == NULL) {
        return;
    }
    *months = 0;
    *days = 0;
    *micros = 0;
    if (res == 0) {
        return;
    }
    duckdb_interval v = duckdb_value_interval((duckdb_result *)res, (idx_t)col, (idx_t)row);
    *months = v.months;
    *days = v.days;
    *micros = v.micros;
}

void blood_duckdb_value_hugeint(uint64_t res, uint64_t col, uint64_t row,
                                uint64_t *lower, int64_t *upper) {
    if (lower == NULL || upper == NULL) {
        return;
    }
    *lower = 0;
    *upper = 0;
    if (res == 0) {
        return;
    }
    duckdb_hugeint v = duckdb_value_hugeint((duckdb_result *)res, (idx_t)col, (idx_t)row);
    *lower = v.lower;
    *upper = v.upper;
}

/* --- prepared statements --- */

int32_t blood_duckdb_prepare(uint64_t conn, const uint8_t *sql, uint64_t sql_len, uint64_t *out_stmt) {
    if (conn == 0 || sql == NULL || out_stmt == NULL) {
        return 2;
    }
    *out_stmt = 0;
    char *zsql = bdb_zstr(sql, sql_len);
    if (zsql == NULL) {
        return 1;
    }
    duckdb_prepared_statement stmt = NULL;
    duckdb_state st = duckdb_prepare((duckdb_connection)conn, zsql, &stmt);
    free(zsql);
    if (st == DuckDBError) {
        if (stmt != NULL) {
            *out_stmt = (uint64_t)stmt;
        }
        return 1;
    }
    *out_stmt = (uint64_t)stmt;
    return 0;
}

uint64_t blood_duckdb_prepare_error(uint64_t stmt, uint8_t *buf, uint64_t cap) {
    if (stmt == 0) {
        return 0;
    }
    return bdb_copy_str(duckdb_prepare_error((duckdb_prepared_statement)stmt), buf, cap);
}

uint64_t blood_duckdb_nparams(uint64_t stmt) {
    if (stmt == 0) {
        return 0;
    }
    return (uint64_t)duckdb_nparams((duckdb_prepared_statement)stmt);
}

int32_t blood_duckdb_param_type(uint64_t stmt, uint64_t idx) {
    if (stmt == 0) {
        return 0;
    }
    return (int32_t)duckdb_param_type((duckdb_prepared_statement)stmt, (idx_t)idx);
}

int32_t blood_duckdb_statement_type(uint64_t stmt) {
    if (stmt == 0) {
        return 0;
    }
    return (int32_t)duckdb_prepared_statement_type((duckdb_prepared_statement)stmt);
}

int32_t blood_duckdb_bind_null(uint64_t stmt, uint64_t idx) {
    if (stmt == 0) {
        return 2;
    }
    return duckdb_bind_null((duckdb_prepared_statement)stmt, (idx_t)idx) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_bind_bool(uint64_t stmt, uint64_t idx, int32_t v) {
    if (stmt == 0) {
        return 2;
    }
    return duckdb_bind_boolean((duckdb_prepared_statement)stmt, (idx_t)idx, v != 0) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_bind_int64(uint64_t stmt, uint64_t idx, int64_t v) {
    if (stmt == 0) {
        return 2;
    }
    return duckdb_bind_int64((duckdb_prepared_statement)stmt, (idx_t)idx, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_bind_uint64(uint64_t stmt, uint64_t idx, uint64_t v) {
    if (stmt == 0) {
        return 2;
    }
    return duckdb_bind_uint64((duckdb_prepared_statement)stmt, (idx_t)idx, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_bind_double(uint64_t stmt, uint64_t idx, double v) {
    if (stmt == 0) {
        return 2;
    }
    return duckdb_bind_double((duckdb_prepared_statement)stmt, (idx_t)idx, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_bind_text(uint64_t stmt, uint64_t idx, const uint8_t *s, uint64_t len) {
    if (stmt == 0 || (s == NULL && len > 0)) {
        return 2;
    }
    return duckdb_bind_varchar_length((duckdb_prepared_statement)stmt, (idx_t)idx,
                                      (const char *)s, (idx_t)len) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_bind_blob(uint64_t stmt, uint64_t idx, const uint8_t *b, uint64_t len) {
    if (stmt == 0 || (b == NULL && len > 0)) {
        return 2;
    }
    return duckdb_bind_blob((duckdb_prepared_statement)stmt, (idx_t)idx,
                            (const void *)b, (idx_t)len) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_bind_timestamp(uint64_t stmt, uint64_t idx, int64_t micros) {
    if (stmt == 0) {
        return 2;
    }
    duckdb_timestamp v;
    v.micros = micros;
    return duckdb_bind_timestamp((duckdb_prepared_statement)stmt, (idx_t)idx, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_bind_date(uint64_t stmt, uint64_t idx, int32_t days) {
    if (stmt == 0) {
        return 2;
    }
    duckdb_date v;
    v.days = days;
    return duckdb_bind_date((duckdb_prepared_statement)stmt, (idx_t)idx, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_bind_time(uint64_t stmt, uint64_t idx, int64_t micros) {
    if (stmt == 0) {
        return 2;
    }
    duckdb_time v;
    v.micros = micros;
    return duckdb_bind_time((duckdb_prepared_statement)stmt, (idx_t)idx, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_bind_interval(uint64_t stmt, uint64_t idx, int32_t months, int32_t days, int64_t micros) {
    if (stmt == 0) {
        return 2;
    }
    duckdb_interval v;
    v.months = months;
    v.days = days;
    v.micros = micros;
    return duckdb_bind_interval((duckdb_prepared_statement)stmt, (idx_t)idx, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_execute(uint64_t stmt, uint64_t *out_res) {
    if (stmt == 0 || out_res == NULL) {
        return 2;
    }
    *out_res = 0;
    duckdb_result *res = (duckdb_result *)malloc(sizeof(duckdb_result));
    if (res == NULL) {
        return 1;
    }
    memset(res, 0, sizeof(*res));
    duckdb_state st = duckdb_execute_prepared((duckdb_prepared_statement)stmt, res);
    *out_res = (uint64_t)res;
    return st == DuckDBError ? 1 : 0;
}

void blood_duckdb_prepare_destroy(uint64_t stmt) {
    if (stmt == 0) {
        return;
    }
    duckdb_prepared_statement handle = (duckdb_prepared_statement)stmt;
    duckdb_destroy_prepare(&handle);
}

/* --- appender --- */

int32_t blood_duckdb_appender_create(uint64_t conn,
                                     const uint8_t *schema, uint64_t schema_len,
                                     const uint8_t *table, uint64_t table_len,
                                     uint64_t *out_app) {
    if (conn == 0 || table == NULL || table_len == 0 || out_app == NULL) {
        return 2;
    }
    *out_app = 0;
    char *ztable = bdb_zstr(table, table_len);
    if (ztable == NULL) {
        return 1;
    }
    char *zschema = NULL;
    if (schema != NULL && schema_len > 0) {
        zschema = bdb_zstr(schema, schema_len);
        if (zschema == NULL) {
            free(ztable);
            return 1;
        }
    }
    duckdb_appender app = NULL;
    duckdb_state st = duckdb_appender_create((duckdb_connection)conn, zschema, ztable, &app);
    free(zschema);
    free(ztable);
    if (st == DuckDBError || app == NULL) {
        if (app != NULL) {
            duckdb_appender_destroy(&app);
        }
        return 1;
    }
    *out_app = (uint64_t)app;
    return 0;
}

uint64_t blood_duckdb_appender_column_count(uint64_t app) {
    if (app == 0) {
        return 0;
    }
    return (uint64_t)duckdb_appender_column_count((duckdb_appender)app);
}

int32_t blood_duckdb_appender_column_type(uint64_t app, uint64_t col) {
    if (app == 0 || col >= duckdb_appender_column_count((duckdb_appender)app)) {
        return 0;
    }
    duckdb_logical_type lt = duckdb_appender_column_type((duckdb_appender)app, (idx_t)col);
    int32_t id = (int32_t)duckdb_get_type_id(lt);
    duckdb_destroy_logical_type(&lt);
    return id;
}

int32_t blood_duckdb_appender_add_column(uint64_t app, const uint8_t *name, uint64_t name_len) {
    if (app == 0 || name == NULL || name_len == 0) {
        return 2;
    }
    char *zname = bdb_zstr(name, name_len);
    if (zname == NULL) {
        return 1;
    }
    duckdb_state st = duckdb_appender_add_column((duckdb_appender)app, zname);
    free(zname);
    return st == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_appender_clear_columns(uint64_t app) {
    if (app == 0) {
        return 2;
    }
    return duckdb_appender_clear_columns((duckdb_appender)app) == DuckDBSuccess ? 0 : 1;
}

uint64_t blood_duckdb_appender_error(uint64_t app, uint8_t *buf, uint64_t cap) {
    if (app == 0) {
        return 0;
    }
    duckdb_error_data data = duckdb_appender_error_data((duckdb_appender)app);
    if (data == NULL) {
        return 0;
    }
    uint64_t n = bdb_copy_str(duckdb_error_data_message(data), buf, cap);
    duckdb_destroy_error_data(&data);
    return n;
}

int32_t blood_duckdb_appender_error_type(uint64_t app) {
    if (app == 0) {
        return 0;
    }
    duckdb_error_data data = duckdb_appender_error_data((duckdb_appender)app);
    if (data == NULL) {
        return 0;
    }
    int32_t kind = (int32_t)duckdb_error_data_error_type(data);
    duckdb_destroy_error_data(&data);
    return kind;
}

int32_t blood_duckdb_appender_begin_row(uint64_t app) {
    if (app == 0) {
        return 2;
    }
    return duckdb_appender_begin_row((duckdb_appender)app) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_appender_end_row(uint64_t app) {
    if (app == 0) {
        return 2;
    }
    return duckdb_appender_end_row((duckdb_appender)app) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_appender_flush(uint64_t app) {
    if (app == 0) {
        return 2;
    }
    return duckdb_appender_flush((duckdb_appender)app) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_appender_close(uint64_t app) {
    if (app == 0) {
        return 2;
    }
    return duckdb_appender_close((duckdb_appender)app) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_appender_destroy(uint64_t app) {
    if (app == 0) {
        return 2;
    }
    duckdb_appender handle = (duckdb_appender)app;
    return duckdb_appender_destroy(&handle) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_append_null(uint64_t app) {
    if (app == 0) {
        return 2;
    }
    return duckdb_append_null((duckdb_appender)app) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_append_bool(uint64_t app, int32_t v) {
    if (app == 0) {
        return 2;
    }
    return duckdb_append_bool((duckdb_appender)app, v != 0) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_append_int64(uint64_t app, int64_t v) {
    if (app == 0) {
        return 2;
    }
    return duckdb_append_int64((duckdb_appender)app, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_append_uint64(uint64_t app, uint64_t v) {
    if (app == 0) {
        return 2;
    }
    return duckdb_append_uint64((duckdb_appender)app, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_append_double(uint64_t app, double v) {
    if (app == 0) {
        return 2;
    }
    return duckdb_append_double((duckdb_appender)app, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_append_text(uint64_t app, const uint8_t *s, uint64_t len) {
    if (app == 0 || (s == NULL && len > 0)) {
        return 2;
    }
    return duckdb_append_varchar_length((duckdb_appender)app, (const char *)s, (idx_t)len) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_append_blob(uint64_t app, const uint8_t *b, uint64_t len) {
    if (app == 0 || (b == NULL && len > 0)) {
        return 2;
    }
    return duckdb_append_blob((duckdb_appender)app, (const void *)b, (idx_t)len) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_append_timestamp(uint64_t app, int64_t micros) {
    if (app == 0) {
        return 2;
    }
    duckdb_timestamp v;
    v.micros = micros;
    return duckdb_append_timestamp((duckdb_appender)app, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_append_date(uint64_t app, int32_t days) {
    if (app == 0) {
        return 2;
    }
    duckdb_date v;
    v.days = days;
    return duckdb_append_date((duckdb_appender)app, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_append_time(uint64_t app, int64_t micros) {
    if (app == 0) {
        return 2;
    }
    duckdb_time v;
    v.micros = micros;
    return duckdb_append_time((duckdb_appender)app, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_append_interval(uint64_t app, int32_t months, int32_t days, int64_t micros) {
    if (app == 0) {
        return 2;
    }
    duckdb_interval v;
    v.months = months;
    v.days = days;
    v.micros = micros;
    return duckdb_append_interval((duckdb_appender)app, v) == DuckDBSuccess ? 0 : 1;
}

int32_t blood_duckdb_append_default(uint64_t app) {
    if (app == 0) {
        return 2;
    }
    return duckdb_append_default((duckdb_appender)app) == DuckDBSuccess ? 0 : 1;
}
