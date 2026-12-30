/* Compile against the distribution's generated header and host static archive. */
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

    puts("C shelf export passed");
    return 0;
}
