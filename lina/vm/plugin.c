#include <stddef.h>
#include <stdint.h>

// Example native registry for source programs. Unknown calls are denied.
int32_t lina_plugin(uint32_t id, uint32_t method, double *column, size_t n) {
    if (id != 7 || method != 255) return 1;
    if (n) column[0] += 1;
    return 0;
}
