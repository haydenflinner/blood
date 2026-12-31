#include "lina_vm.h"
#include <assert.h>
#include <inttypes.h>
#include <stdio.h>
#include <string.h>

static uint8_t out[1 << 20], state[1 << 20], diag[4096];

int32_t lina_host_call(uint64_t ctx, uint16_t module, uint16_t fn, const uint8_t *req, uint32_t req_len,
                       const uint8_t *bulk, uint32_t bulk_len, uint8_t *resp, uint32_t cap, uint32_t *resp_len) {
    (void)ctx; (void)req; (void)req_len; (void)bulk; (void)bulk_len; (void)resp; (void)cap;
    assert(module == 900 && fn == 1);
    *resp_len = 0;
    return 2;
}

static uint64_t compile(const char *src) {
    memset(diag, 0, sizeof diag);
    uint64_t id = lina_vm_compile((const uint8_t *)src, strlen(src), 1, diag, sizeof diag);
    if (!id) fprintf(stderr, "%s\n", diag);
    assert(id);
    return id;
}

static void yield_frame(uint64_t id) {
    int32_t n = lina_vm_resume(id, 0, 4, out, sizeof out);
    if (n != 1) fprintf(stderr, "resume rc %" PRId32 "\n", n);
    assert(n == 1);
}

static void hash(uint64_t id, uint8_t digest[static 32]) {
    assert(lina_vm_state_hash(id, digest, 32) == 32);
}

static void report_hash(const uint8_t digest[static 32]) {
    for (size_t i = 0; i < 32; i++) printf("%02x", (unsigned)digest[i]);
    puts("");
}

static void replace(char *dst, size_t cap, const char *before, const char *after) {
    char *where = strstr(dst, before);
    assert(where);
    size_t head = (size_t)(where - dst), old = strlen(before), new_len = strlen(after);
    assert(head + new_len + strlen(where + old) + 1 <= cap);
    memmove(where + new_len, where + old, strlen(where + old) + 1);
    memcpy(where, after, new_len);
}

static void contains(int32_t n, const char *fragment) {
    assert(n > 0 && (size_t)n < sizeof out);
    out[n] = 0;
    if (!strstr((char *)out, fragment)) fprintf(stderr, "%s\n", out);
    assert(strstr((char *)out, fragment));
}

#define TEXT(s) (const uint8_t *)(s), (uint32_t)(sizeof(s) - 1)

int main(int argc, char **argv) {
    assert(argc == 2 || argc == 3);
    FILE *f = fopen(argv[1], "rb");
    assert(f);
    char src[4096], edit[4096];
    size_t len = fread(src, 1, sizeof src - 1, f);
    assert(feof(f) && fclose(f) == 0);
    src[len] = 0;
    uint64_t a = compile(src), b = compile(src);
    uint8_t first[32], second[32], readback[32];
    assert(lina_vm_state_hash(a, out, 31) == 0);
    assert(lina_vm_state_hash(0, out, 32) == -1);
    yield_frame(a); yield_frame(b);
    hash(a, first); hash(b, readback);
    assert(memcmp(first, readback, 32) == 0);
    report_hash(first);

    uint64_t snap = lina_vm_snapshot(a);
    assert(snap);
    yield_frame(a);
    hash(a, second);
    assert(memcmp(first, second, 32) != 0);
    report_hash(second);
    assert(lina_vm_restore(a, snap) == 0);
    hash(a, readback);
    assert(memcmp(first, readback, 32) == 0);

    int32_t blob = lina_vm_export_state_json(a, state, sizeof state);
    assert(blob > 0);
    assert(lina_vm_export_state_json(a, out, 1) == 0);
    assert(lina_vm_export_state_held(a) == blob);
    assert(lina_vm_take_reply(a, out, (size_t)blob - 1) == 0);
    assert(lina_vm_take_reply(a, out, sizeof out) == blob && memcmp(out, state, (size_t)blob) == 0);
    assert(lina_vm_take_reply(a, out, sizeof out) == 0);
    assert(lina_vm_export_state_held(0) == INT32_MIN && lina_vm_take_reply(0, out, sizeof out) == -1);
    int32_t summary = lina_vm_inspect_held(a, 0, NULL, 0);
    assert(summary > 0 && lina_vm_take_reply(a, out, sizeof out) == summary);
    int32_t absent = lina_vm_call_held(a, 0, TEXT("absent"), NULL, 0);
    assert(absent < 0 && lina_vm_take_reply(a, out, sizeof out) == -absent);
    if (argc == 3) {
        FILE *portable = fopen(argv[2], "wb");
        assert(portable);
        assert(fwrite(state, 1, (size_t)blob, portable) == (size_t)blob && fclose(portable) == 0);
    }

    strcpy(edit, src);
    replace(edit, sizeof edit, "w.count += 1", "w.count += 2");
    const char hook[] = "fn yield_frame() -> () @host(900, 1) { () }\n";
    replace(edit, sizeof edit, hook, "");
    assert(strlen(edit) + sizeof hook <= sizeof edit);
    strcat(edit, hook);
    uint64_t updated = compile(edit);
    assert(lina_vm_import_state_json(updated, state, (uint32_t)blob, out, 1) == 0);
    contains(lina_vm_import_state_json(updated, state, (uint32_t)blob, out, sizeof out), "\"carried\"");
    yield_frame(updated);
    contains(lina_vm_inspect(updated, 4, TEXT("world"), out, sizeof out), "\"value\":\"[3,");
    hash(updated, readback);
    report_hash(readback);

    strcpy(edit, src);
    replace(edit, sizeof edit, "let stamp = 11", "let stamp = \"11\"");
    uint64_t bad_type = compile(edit);
    hash(bad_type, first);
    contains(-lina_vm_import_state_json(bad_type, state, (uint32_t)blob, out, sizeof out), "type changed for global");
    hash(bad_type, readback);
    assert(memcmp(first, readback, 32) == 0);

    strcpy(edit, src);
    replace(edit, sizeof edit, "@host(900, 1)", "@host(900, 2)");
    uint64_t bad_site = compile(edit);
    contains(-lina_vm_import_state_json(bad_site, state, (uint32_t)blob, out, sizeof out), "paused site");
    contains(-lina_vm_import_state_json(bad_site, TEXT("{}"), out, sizeof out), "malformed");

    uint64_t before = compile("struct Point { x: int, y: str }\nlet p = Point { x = 7, y = \"north\" }\n");
    uint64_t after = compile("struct Point { y: str, x: int }\nlet p = Point { x = 0, y = \"\" }\n");
    uint64_t bad_field = compile("struct Point { x: str, y: str }\nlet p = Point { x = \"\", y = \"\" }\n");
    assert(lina_vm_resume(before, 0, 0, out, sizeof out) == 0);
    blob = lina_vm_export_state_json(before, state, sizeof state);
    assert(blob > 0);
    contains(-lina_vm_import_state_json(bad_field, state, (uint32_t)blob, out, sizeof out), "changed field");
    contains(lina_vm_import_state_json(after, state, (uint32_t)blob, out, sizeof out), "\"carried\"");
    contains(lina_vm_inspect(after, 4, TEXT("p"), out, sizeof out), "\"value\":\"[north, 7]\"");
    uint64_t sessions[] = {a, b, updated, bad_type, bad_site, before, after, bad_field};
    for (size_t i = 0; i < sizeof sessions / sizeof sessions[0]; i++) lina_vm_free(sessions[i]);
    lina_vm_snap_drop(snap);
}
