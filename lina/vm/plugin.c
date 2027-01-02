#include <stddef.h>
#include <stdint.h>
#include <string.h>

// Weak fallback native plugin registry for standalone `lina-vm` and unit tests.
// Strong host definitions (e.g. Rust `literate-eval`) override both symbols.
__attribute__((weak))
int32_t lina_plugin(uint64_t id, uint32_t method, const uint8_t *request, size_t size, double *column, size_t n) {
    (void)request;
    if (id == 1 && method == 1 && !n) return 0;
    if (size || id != 7 || method != 255) return 1;
    if (n) column[0] += 1;
    return 0;
}

static uint16_t read_u16_le(const uint8_t *p) {
    return (uint16_t)p[0] | ((uint16_t)p[1] << 8);
}

static uint32_t read_u32_le(const uint8_t *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

static void write_u16_le(uint8_t *p, uint16_t v) {
    p[0] = (uint8_t)(v & 0xFFu);
    p[1] = (uint8_t)((v >> 8) & 0xFFu);
}

static void write_u32_le(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v & 0xFFu);
    p[1] = (uint8_t)((v >> 8) & 0xFFu);
    p[2] = (uint8_t)((v >> 16) & 0xFFu);
    p[3] = (uint8_t)((v >> 24) & 0xFFu);
}

static int32_t write_tlv_handle(uint8_t *out, uint32_t cap, uint32_t *len_out, uint16_t tag, uint32_t slot) {
    *len_out = 7u;
    if (cap < 7u) return -3;
    out[0] = 0x06u;
    write_u16_le(out + 1, tag);
    write_u32_le(out + 3, slot);
    return 0;
}

static int32_t write_tlv_utf8(uint8_t *out, uint32_t cap, uint32_t *len_out, const char *s, int32_t status) {
    uint32_t slen = (uint32_t)strlen(s);
    uint32_t total = 5u + slen;
    *len_out = total;
    if (cap < total) return -3;
    out[0] = 0x04u;
    write_u32_le(out + 1, slen);
    if (slen > 0u) memcpy(out + 5, s, slen);
    return status;
}

__attribute__((weak))
int32_t lina_host_call(
    uint64_t session_ctx,
    uint16_t mod_id,
    uint16_t fn_id,
    const uint8_t *req_tlv_ptr,
    uint32_t req_tlv_len,
    const uint8_t *bulk_ptr,
    uint32_t bulk_len,
    uint8_t *resp_tlv_out,
    uint32_t resp_tlv_cap,
    uint32_t *resp_tlv_len_out
) {
    (void)bulk_ptr;
    (void)bulk_len;
    if (resp_tlv_len_out) *resp_tlv_len_out = 0u;
    if (session_ctx != 0x7E57ULL || !resp_tlv_len_out) {
        return -3;
    }

    // Test fixture module 900 (`session_tests.blood`).
    if (mod_id == 900u) {
        if (fn_id == 1u || fn_id == 2u) {
            *resp_tlv_len_out = 0u;
            return 2; // Yield
        }
        if (fn_id == 3u) {
            return write_tlv_utf8(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, "boom", 1);
        }
        if (fn_id == 4u) {
            if (resp_tlv_cap < 9u) return -3;
            resp_tlv_out[0] = 0x02u;
            memset(resp_tlv_out + 1, 0, 8u);
            resp_tlv_out[1] = 0x80u;
            resp_tlv_out[2] = 0x02u; // 640
            *resp_tlv_len_out = 9u;
            return 0;
        }
        if (fn_id == 5u) {
            return write_tlv_utf8(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, "a secret of the last call", 0);
        }
        if (fn_id == 6u) {
            // Claims eight bytes of text that it never writes.
            resp_tlv_out[0] = 0x04u;
            write_u32_le(resp_tlv_out + 1, 8u);
            *resp_tlv_len_out = 13u;
            return 0;
        }
        if (fn_id == 7u) {
            // Longer than the first buffer. The refused try writes to it all the same.
            uint32_t total = 70005u;
            *resp_tlv_len_out = total;
            memset(resp_tlv_out, 'x', resp_tlv_cap < total ? resp_tlv_cap : total);
            if (resp_tlv_cap < total) return -3;
            resp_tlv_out[0] = 0x04u;
            write_u32_le(resp_tlv_out + 1, total - 5u);
            return 0;
        }
        if (fn_id == 8u) {
            // A key-value read: "owner" holds 640, "name" holds text, any other key is null.
            if (!req_tlv_ptr || req_tlv_len < 9u || read_u32_le(req_tlv_ptr) != 1u || resp_tlv_cap < 9u) return -3;
            uint32_t key_len = read_u32_le(req_tlv_ptr + 5);
            if (key_len == 4u && !memcmp(req_tlv_ptr + 9, "name", 4u)) {
                return write_tlv_utf8(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, "ada", 0);
            }
            if (key_len == 5u && !memcmp(req_tlv_ptr + 9, "owner", 5u)) {
                resp_tlv_out[0] = 0x02u;
                memset(resp_tlv_out + 1, 0, 8u);
                resp_tlv_out[1] = 0x80u;
                resp_tlv_out[2] = 0x02u;
                *resp_tlv_len_out = 9u;
                return 0;
            }
            resp_tlv_out[0] = 0x00u;
            *resp_tlv_len_out = 1u;
            return 0;
        }
        if (fn_id == 9u) {
            // 1000 floats, half their index each, as one packed list (tag 0x0C, element kind 5).
            uint32_t total = 6u + 8000u;
            *resp_tlv_len_out = total;
            if (resp_tlv_cap < total) return -3;
            resp_tlv_out[0] = 0x0Cu;
            resp_tlv_out[1] = 5u;
            write_u32_le(resp_tlv_out + 2, 1000u);
            for (uint32_t i = 0; i < 1000u; i++) {
                double half = (double)i * 0.5;
                memcpy(resp_tlv_out + 6u + i * 8u, &half, 8u);
            }
            return 0;
        }
        if (fn_id == 10u) {
            // `open(n)`: a new handle each time, whose last digit is `n`. `open(-1)` is handle 1 or 2.
            static uint32_t opened = 0u;
            if (!req_tlv_ptr || req_tlv_len != 13u) return -3;
            opened += 1u;
            uint32_t n = read_u32_le(req_tlv_ptr + 5);
            uint32_t slot = n == 0xFFFFFFFFu ? 1u + opened % 2u : opened * 10u + n;
            return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 1u, slot);
        }
        return -3;
    }

    // Equality of two handles. Those that function 10 opened are equal when they stand for the
    // same number; a handle below 10 cannot be compared.
    if (mod_id == 0u && fn_id == 1u) {
        if (!req_tlv_ptr || req_tlv_len != 18u || read_u32_le(req_tlv_ptr) != 2u
            || req_tlv_ptr[4] != 0x06u || req_tlv_ptr[11] != 0x06u) return -3;
        uint32_t left = read_u32_le(req_tlv_ptr + 7);
        uint32_t right = read_u32_le(req_tlv_ptr + 14);
        if (left < 10u || right < 10u) {
            return write_tlv_utf8(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, "the frame is closed", 1);
        }
        resp_tlv_out[0] = 0x01u;
        resp_tlv_out[1] = left % 10u == right % 10u;
        *resp_tlv_len_out = 2u;
        return 0;
    }

    // Test fixture module 29 (`std::polars` handle & `rows<T>` round-trip in `session_tests.blood`).
    if (mod_id == 29u) {
        if (fn_id == 1u) {
            return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 1u, 103u);
        }
        if (fn_id == 121u) {
            if (!req_tlv_ptr || req_tlv_len < 24u || read_u32_le(req_tlv_ptr) != 1u) return -3;
            return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 1u, 121u);
        }
        if (fn_id == 112u) {
            // One DataFrame handle and one UTF-8 column name.
            if (!req_tlv_ptr || req_tlv_len != 17u || read_u32_le(req_tlv_ptr) != 2u) return -3;
            if (req_tlv_ptr[4] != 0x06u || read_u16_le(req_tlv_ptr + 5) != 1u || read_u32_le(req_tlv_ptr + 7) != 103u) return -3;
            if (req_tlv_ptr[11] != 0x04u || read_u32_le(req_tlv_ptr + 12) != 1u || req_tlv_ptr[16] != 'x') return -3;
            return write_tlv_utf8(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, "[1]", 0);
        }

        if (fn_id == 2u) {
            // `polars::from_json(...) -> DataFrame!`
            return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 1u, 101u);
        }
        if (fn_id == 10u || fn_id == 13u || fn_id == 32u) {
            // `col`, `lit_float`, `PlExpr.lt` -> `PlExpr` handle (tag 2, slot 201)
            return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 2u, 201u);
        }
        if (fn_id == 24u || fn_id == 25u) {
            if (!req_tlv_ptr || req_tlv_len != 20u || read_u32_le(req_tlv_ptr) != 2u
                || req_tlv_ptr[4] != 6u || read_u16_le(req_tlv_ptr + 5) != 2u
                || read_u32_le(req_tlv_ptr + 7) != 201u || req_tlv_ptr[11] != 2u
                || read_u32_le(req_tlv_ptr + 12) != 1u || read_u32_le(req_tlv_ptr + 16) != 0u) return -3;
            return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 2u, 201u);
        }
        if (fn_id == 15u) {
            // Polars string literal "open" is a distinct handle from the source column.
            if (!req_tlv_ptr || req_tlv_len != 13u || read_u32_le(req_tlv_ptr) != 1u
                || req_tlv_ptr[4] != 0x04u || read_u32_le(req_tlv_ptr + 5) != 4u
                || memcmp(req_tlv_ptr + 9, "open", 4u) != 0) return -3;
            return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 2u, 202u);
        }
        if (fn_id == 34u || fn_id == 35u) {
            // Verify that comparison receives two PlExpr handles in source order.
            uint32_t first = fn_id == 34u ? 201u : 202u;
            uint32_t second = fn_id == 34u ? 202u : 201u;
            if (!req_tlv_ptr || req_tlv_len != 18u || read_u32_le(req_tlv_ptr) != 2u
                || req_tlv_ptr[4] != 0x06u || read_u16_le(req_tlv_ptr + 5) != 2u
                || req_tlv_ptr[11] != 0x06u || read_u16_le(req_tlv_ptr + 12) != 2u) return -3;
            uint32_t left = read_u32_le(req_tlv_ptr + 7);
            uint32_t right = read_u32_le(req_tlv_ptr + 14);
            if (left == 201u && right == 201u && fn_id == 34u)
                return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 2u, 201u);
            if ((left != first || right != second) && !(left == 201u && right == 201u)) return -3;
            return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 2u, 200u + fn_id);
        }
        if (fn_id == 36u || fn_id == 37u) {
            if (!req_tlv_ptr || req_tlv_len != 18u || read_u32_le(req_tlv_ptr) != 2u
                || req_tlv_ptr[4] != 6u || read_u16_le(req_tlv_ptr + 5) != 2u
                || read_u32_le(req_tlv_ptr + 7) != 201u || req_tlv_ptr[11] != 6u
                || read_u16_le(req_tlv_ptr + 12) != 2u || read_u32_le(req_tlv_ptr + 14) != 235u) return -3;
            return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 2u, 200u + fn_id);
        }
        if (fn_id >= 81u && fn_id <= 85u) {
            // Verify the checked expression handle chain and the datetime unit's scalar wire type.
            uint32_t expected = fn_id == 83u ? 281u : fn_id == 84u ? 282u : fn_id == 85u ? 283u : 201u;
            uint32_t argc = fn_id == 82u ? 2u : 1u;
            uint32_t bytes = fn_id == 82u ? 18u : 11u;
            if (!req_tlv_ptr || req_tlv_len != bytes || read_u32_le(req_tlv_ptr) != argc
                || req_tlv_ptr[4] != 6u || read_u16_le(req_tlv_ptr + 5) != 2u
                || read_u32_le(req_tlv_ptr + 7) != expected) return -3;
            if (fn_id == 82u && (req_tlv_ptr[11] != 4u || read_u32_le(req_tlv_ptr + 12) != 2u
                || memcmp(req_tlv_ptr + 16, "ms", 2u) != 0)) return -3;
            uint32_t slot = fn_id >= 84u ? 201u : 200u + fn_id;
            return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 2u, slot);
        }
        if (fn_id == 48u) {
            // `DataFrame.filter(self, pred)` -> verify two Handle args (tag 1 slot 101, tag 2 slot 201)
            if (!req_tlv_ptr || req_tlv_len < 4u + 7u + 7u) return -3;
            if (read_u32_le(req_tlv_ptr) != 2u) return -3;
            if (req_tlv_ptr[4] != 0x06u || read_u16_le(req_tlv_ptr + 5) != 1u || read_u32_le(req_tlv_ptr + 7) != 101u) return -3;
            if (req_tlv_ptr[11] != 0x06u || read_u16_le(req_tlv_ptr + 12) != 2u || read_u32_le(req_tlv_ptr + 14) != 201u) return -3;
            return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 1u, 102u);
        }
        if (fn_id == 12u) {
            if (!req_tlv_ptr || req_tlv_len != 13u || read_u32_le(req_tlv_ptr) != 1u
                || req_tlv_ptr[4] != 2u || read_u32_le(req_tlv_ptr + 5) != 3u
                || read_u32_le(req_tlv_ptr + 9) != 0u) return -3;
            return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 2u, 206u);
        }
        if (fn_id == 30u) {
            if (!req_tlv_ptr || req_tlv_len != 18u || read_u32_le(req_tlv_ptr) != 2u
                || req_tlv_ptr[4] != 6u || read_u16_le(req_tlv_ptr + 5) != 2u
                || read_u32_le(req_tlv_ptr + 7) != 201u
                || req_tlv_ptr[11] != 6u || read_u16_le(req_tlv_ptr + 12) != 2u
                || read_u32_le(req_tlv_ptr + 14) != 206u) return -3;
            return write_tlv_handle(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, 2u, 201u);
        }
        if (fn_id == 41u) {
            // `DataFrame.height(self) -> int`
            if (!req_tlv_ptr || req_tlv_len < 11u || req_tlv_ptr[4] != 0x06u || read_u32_le(req_tlv_ptr + 7) != 102u) return -3;
            if (resp_tlv_cap < 9u) return -3;
            resp_tlv_out[0] = 0x02u;
            memset(resp_tlv_out + 1, 0, 8u);
            resp_tlv_out[1] = 1u;
            *resp_tlv_len_out = 9u;
            return 0;
        }
        if (fn_id == 40u) {
            if (req_tlv_ptr && req_tlv_len == 11u && req_tlv_ptr[4] == 0x06u && read_u16_le(req_tlv_ptr + 5) == 1u && read_u32_le(req_tlv_ptr + 7) == 103u) {
                return write_tlv_utf8(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, "[{\"x\":1}]", 0);
            }
            // `DataFrame.rows<T>(self) -> [T]!` (JSON wire decoded by `JsonDefs` in VM)
            if (!req_tlv_ptr || req_tlv_len < 11u || req_tlv_ptr[4] != 0x06u || read_u32_le(req_tlv_ptr + 7) != 102u) return -3;
            return write_tlv_utf8(resp_tlv_out, resp_tlv_cap, resp_tlv_len_out, "[{\"step\":2,\"loss\":0.25}]", 0);
        }
    }

    return -3;
}
