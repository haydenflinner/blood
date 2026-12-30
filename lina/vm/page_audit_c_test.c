/* Link the generated host archive with plugin.c and include lina_vm.h. */
#include "lina_vm.h"

#include <assert.h>
#include <stdio.h>
#include <string.h>

#define TEXT(s) (const uint8_t *)(s), strlen(s)
#define OUTPUT out, sizeof(out) - 1

int main(void) {
    uint8_t out[8192];
    const char *name = "demo";
    const char *own = "use \"Kit\";\ncheck roll() >= 0\n";
    const char *includes =
        "[{\"name\":\"kit\",\"src\":\"fn roll() -> int { let _s = \\\"😀\\\"; let spare = 1; int::random(10) }\\nprint(1)\\n\"}]";
    int32_t len = lina_audit_page_json(TEXT(name), TEXT(own), TEXT(includes), OUTPUT);
    assert(len > 0);
    out[len] = 0;
    const char *json = (const char *)out;
    assert(strstr(json, "\"pages\":[{\"name\":\"demo\",\"fx\":[\"rng\"],\"unaudited\":false}"));
    assert(strstr(json, "{\"name\":\"Kit\",\"fx\":[\"io\"],\"unaudited\":false}"));
    assert(strstr(json, "\"warnings\":[{"));
    assert(strstr(json, "[Kit:1:39]") && strstr(json, "\"len\":5"));
    assert(strstr(json, "unused variable `spare`"));

    const char *ungraded = "fn call_host() @host(42, 2) @fx(\"pure\");\ncall_host()";
    len = lina_audit_page_json(TEXT(name), TEXT(ungraded), TEXT("[]"), OUTPUT);
    assert(len > 0);
    out[len] = 0;
    assert(strstr(json, "\"unaudited\":true"));
    assert(strstr(json, "[\"doc\",\"net\",\"rng\",\"yield\",\"io\",\"time\",\"…\"]"));

    len = lina_audit_page_json(TEXT(name), TEXT(own), TEXT("[]"), OUTPUT);
    assert(len < 0);
    out[-len] = 0;
    assert(strstr(json, "unresolved includes: Kit"));
    assert(lina_audit_page_json(TEXT(name), TEXT(own), TEXT("{}"), OUTPUT) < 0);
    assert(lina_audit_page_json(TEXT(name), TEXT(own), TEXT(includes), out, 1) == 0);
    assert(lina_audit_page_json(TEXT("\xff"), TEXT(own), TEXT(includes), OUTPUT) == 0);
    puts("C page audit ABI passed");
}
