/* Link the distribution's generated header and host static archive with plugin.c. */
#include "lina_vm.h"

#include <assert.h>
#include <stdio.h>
#include <string.h>

#define TEXT(s) (const uint8_t *)(s), strlen(s)
#define OUTPUT out, sizeof(out) - 1

static const char *result(uint8_t *out, int32_t len) {
    assert(len > 0);
    out[len] = 0;
    return (const char *)out;
}

int main(void) {
    uint8_t out[16384];
    const char *shelf =
        "// \xf0\x9f\x98\x80\n"
        "enum Choice { Yes, No, Data(int) }\n"
        "struct Shelf @tag { label: Choice, secret: str @secret, pii: str @pii,\n"
        "// @secret\n legacy: str }\n"
        "let x = Shelf { label = Choice::Yes, secret = \"AAA\", pii = \"BBB\", legacy = \"CCC\" }";
    const char *json = result(out, lina_shelf_fields_json(TEXT(shelf), OUTPUT));
    char start[64];
    const size_t utf16 = (size_t)(strstr(shelf, "Choice::Yes") - shelf) - 2;
    snprintf(start, sizeof(start), "\"start\":%zu", utf16);
    assert(strstr(json, start));
    assert(strstr(json, "\"choices\":[\"Yes\",\"No\"]"));
    assert(!strstr(json, "AAA") && !strstr(json, "BBB") && !strstr(json, "CCC"));
    assert(lina_shelf_fields_json(TEXT(shelf), out, 1) == 0);

    const char *src = "fn dep() -> int { 1 }\nfn entry() -> int { dep() }";
    json = result(out, lina_store_extract_json(TEXT(src), TEXT("{}"), OUTPUT));
    assert(strstr(json, "\"canonical\"") && strstr(json, "\"token\""));
    const char *entry = strstr(json, "\"name\":\"entry\"");
    assert(entry);
    const char *addr = strstr(entry, "\"scoped\":\"");
    assert(addr);
    addr += strlen("\"scoped\":\"");
    char root[65];
    memcpy(root, addr, 64);
    root[64] = 0;
    const char *map = strstr(json, "\"blobs\":{");
    assert(map);
    map += strlen("\"blobs\":");
    char blobs[8192];
    const size_t map_len = strlen(map) - 1;
    assert(map_len < sizeof(blobs));
    memcpy(blobs, map, map_len);
    blobs[map_len] = 0;

    json = result(out, lina_store_link_json(TEXT(root), TEXT(blobs), OUTPUT));
    assert(strstr(json, "\"source\":") && strstr(json, root));
    assert(lina_store_link_json(TEXT(root), TEXT("{}"), OUTPUT) < 0);
    json = result(out, lina_store_callers_json(TEXT(src), TEXT("dep"), OUTPUT));
    assert(strstr(json, "\"names\":[\"entry\"]"));
    json = result(out, lina_store_edit_json(TEXT(src), TEXT("dep"), TEXT("fn dep() -> int { 2 }"), OUTPUT));
    assert(strstr(json, "\"start\":0") && strstr(json, "\"delete_count\":21"));
    json = result(out, lina_store_rename_json(TEXT(src), TEXT("dep"), TEXT("other"), OUTPUT));
    assert(strstr(json, "fn other()") && strstr(json, "{ dep() }"));
    char marked[256];
    snprintf(marked, sizeof(marked), "\"@dep:ignored\" @dep:%s", root);
    json = result(out, lina_store_deps_json(TEXT(marked), OUTPUT));
    assert(strstr(json, root) && !strstr(json, "ignored"));
    puts("C shelf and desktop store exports passed");
    return 0;
}
