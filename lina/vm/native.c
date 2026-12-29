// Native embedding fixture. Link against the generated header and static archive.
#include "vm.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define CHECK(expr) do { if (!(expr)) { fprintf(stderr, "failed: %s\n", #expr); abort(); } } while (0)

enum { rows = 1025 };
static double data[3 * rows];
static size_t calls;

int32_t lina_plugin(uint64_t id, uint32_t method, const uint8_t *request, size_t size, double *column, size_t n) {
    ++calls;
    (void)request;
    if (size || id != 7 || method != 255) return 1;
    CHECK(n == rows);
    column[0] += 1;
    return 0;
}

static uint64_t now(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000 + ts.tv_nsec;
}

static int32_t run(const uint32_t *code, size_t count, size_t n) {
    int32_t status = lina_execute(code, count, 3, data, 3 * n);
    CHECK(!blood_last_trap_code());
    return status;
}

int main(int argc, char **argv) {
    // Golden assembly checked in vm.lina.
    const uint32_t code[] = {16777729, 131586, 4278649347};
    for (size_t i = 0; i < rows; ++i) {
        data[i] = (double)i - 3.5;
        data[rows + i] = 2.25 - i * 0.5;
    }
    uint64_t start = now();
    CHECK(run(code, 3, rows) == 0);
    uint64_t first = now() - start;
    CHECK(calls == 1);
    for (size_t i = 0; i < rows; ++i) {
        double x = (double)i - 3.5;
        double y = 2.25 - i * 0.5;
        CHECK(data[i] == x && data[rows + i] == y);
        CHECK(data[2 * rows + i] == (x + y) * x + (i == 0));
    }
    if (argc == 2 && strcmp(argv[1], "--once") == 0) return 0;
    const uint32_t bad[] = {code[2], 0};
    CHECK(run(bad, 2, rows) == -2 && calls == 1);
    CHECK(run((uint32_t[]){3}, 1, rows) == -3 && calls == 2);
    for (int i = 0; i < 1000; ++i) CHECK(run(code, 3, rows) == 0);
    start = now();
    for (int i = 0; i < 10000; ++i) CHECK(run(code, 3, rows) == 0);
    double warm = (now() - start) / 10000.0;
    CHECK(calls == 11002);
    printf("native first %.3f us, warm %.3f us\n", first / 1000.0, warm / 1000.0);
    return 0;
}
