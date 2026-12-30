#include "lina_vm.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

static uint8_t out[1 << 17], saved[1 << 17], diagnostics[4096];

static void contains(int32_t n, const char *fragment) {
    assert(n > 0 && (size_t)n < sizeof out);
    out[n] = 0;
    if (!strstr((char *)out, fragment)) fprintf(stderr, "%s\n", out);
    assert(strstr((char *)out, fragment));
}

static void save(const char *directory, const char *name, int32_t n) {
    char path[4096];
    int len = snprintf(path, sizeof path, "%s/%s.json", directory, name);
    assert(len > 0 && (size_t)len < sizeof path);
    FILE *f = fopen(path, "wb");
    assert(f);
    assert(fwrite(out, 1, (size_t)n, f) == (size_t)n);
    assert(fclose(f) == 0);
}

static void trial(uint64_t id) {
    const uint8_t args[] = {2, 0, 0, 0, 2, 5, 0, 0, 0, 0, 0, 0, 0, 2, 10, 0, 0, 0, 0, 0, 0, 0};
    const uint8_t fn[] = "choose";
    int32_t n = lina_vm_call(id, 0, fn, sizeof fn - 1, args, sizeof args, out, sizeof out);
    assert(n == 9 && out[0] == 2 && out[1] == 10);
}

int main(int argc, char **argv) {
    assert(argc == 3);
    FILE *f = fopen(argv[1], "rb");
    assert(f);
    uint8_t source[4096];
    size_t len = fread(source, 1, sizeof source, f);
    assert(feof(f) && fclose(f) == 0);
    uint64_t id = lina_vm_compile(source, len, 0, diagnostics, sizeof diagnostics);
    if (!id) fprintf(stderr, "%s\n", (char *)diagnostics);
    assert(id);
    assert(lina_vm_coverage_control(0, 1, 0) == -1);
    assert(lina_vm_coverage_control(id, 2, 0) == -2);
    assert(lina_vm_coverage_plan_json(id, out, 1) == 0);
    int32_t plan = lina_vm_coverage_plan_json(id, out, sizeof out);
    contains(plan, "\"kind\":\"call\"");
    contains(plan, "\"detail\":\"unseen\"");
    contains(plan, "\"detail\":\"Meter.n\"");
    save(argv[2], "plan", plan);

    assert(lina_vm_coverage_control(id, 1, 1) == 0);
    assert(lina_vm_resume(id, 0, 0, out, sizeof out) == 0);
    int32_t report = lina_vm_coverage_report_json(id, out, sizeof out);
    contains(report, "\"mask\":[0,-1]");
    contains(report, "\"mask\":[1,1]");
    contains(report, "\"mask\":[1,0]");
    save(argv[2], "checks", report);

    assert(lina_vm_coverage_control(id, 1, 1) == 0);
    trial(id);
    report = lina_vm_coverage_report_json(id, out, sizeof out);
    contains(report, "\"lhs\":\"10\",\"rhs\":\"7\",\"distance\":3");
    save(argv[2], "trial", report);
    memcpy(saved, out, (size_t)report);

    assert(lina_vm_coverage_control(id, 0, 0) == 0);
    trial(id);
    assert(lina_vm_coverage_report_json(id, out, sizeof out) == report);
    assert(memcmp(saved, out, (size_t)report) == 0);
    assert(lina_vm_coverage_control(id, 1, 1) == 0);
    trial(id);
    assert(lina_vm_coverage_report_json(id, out, sizeof out) == report);
    assert(memcmp(saved, out, (size_t)report) == 0);

    lina_vm_free(id);
    puts("C11 coverage and campaign probe replay passed");
}
