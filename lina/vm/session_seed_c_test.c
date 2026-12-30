/* Link the generated header and VM archive with plugin.c. */
#include "lina_vm.h"

#include <assert.h>
#include <stdio.h>
#include <string.h>

static const uint8_t source[] =
    "let boot_draw = int::random(1000000007)\n"
    "fn draw() -> [int] { [boot_draw, int::random(1000000007)] }";
static const uint8_t draw_name[] = "draw";
static const uint8_t no_args[] = {7, 0, 0, 0, 0};
static const uint64_t seed = UINT64_C(0x8123456789abcdef);

enum { draws = 5, result_bytes = 23 };
typedef uint8_t Sequence[draws][result_bytes];

static uint64_t make_session(void) {
    uint8_t diag[2048] = {0};
    uint64_t id = lina_vm_compile(source, sizeof(source) - 1, 0, diag, sizeof(diag) - 1);
    if (!id) fprintf(stderr, "%s\n", (const char *)diag);
    assert(id);
    return id;
}

static void boot(uint64_t id, uint64_t initial) {
    uint8_t diag[2048] = {0};
    assert(lina_vm_set_seed(id, initial) == 0);
    assert(lina_vm_resume(id, 0, 0, diag, sizeof(diag)) == 0);
    assert(lina_vm_set_seed(id, initial) == -2);
}

static void collect(uint64_t id, Sequence result) {
    for (size_t i = 0; i < draws; ++i) {
        assert(lina_vm_call(id, 0, draw_name, sizeof(draw_name) - 1, no_args, sizeof(no_args),
                            result[i], sizeof(result[i])) == result_bytes);
    }
}

int main(void) {
    Sequence first, after_checkpoint, replay, reboot, fresh, different;
    assert(lina_vm_set_seed(0, seed) == -1);

    uint64_t id = make_session();
    uint64_t before_boot = lina_vm_snapshot(id);
    assert(before_boot);
    boot(id, seed);
    collect(id, first);
    uint64_t checkpoint = lina_vm_snapshot(id);
    assert(checkpoint);
    collect(id, after_checkpoint);
    assert(lina_vm_restore(id, checkpoint) == 0);
    collect(id, replay);
    assert(memcmp(after_checkpoint, replay, sizeof(replay)) == 0);

    assert(lina_vm_restore(id, before_boot) == 0);
    boot(id, seed);
    collect(id, reboot);
    assert(memcmp(first, reboot, sizeof(reboot)) == 0);
    lina_vm_snap_drop(checkpoint);
    lina_vm_snap_drop(before_boot);
    lina_vm_free(id);

    id = make_session();
    boot(id, seed);
    collect(id, fresh);
    assert(memcmp(first, fresh, sizeof(fresh)) == 0);
    lina_vm_free(id);

    id = make_session();
    boot(id, seed ^ (UINT64_C(1) << 63));
    collect(id, different);
    assert(memcmp(first, different, sizeof(different)) != 0);
    lina_vm_free(id);
    fputs("seeded trace ", stdout);
    for (size_t i = 0; i < draws; ++i) {
        for (size_t j = 0; j < result_bytes; ++j) printf("%02x", (unsigned)first[i][j]);
    }
    putchar('\n');
    puts("C resident RNG seeding, reboot and snapshot replay passed");
}
