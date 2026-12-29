#include <stddef.h>
#include <stdint.h>

// Example native registry for source programs. Unknown calls are denied.
int32_t lina_plugin(uint64_t id, uint32_t method, const uint8_t *request, size_t size, double *column, size_t n) {
    (void)request;
    if (id == 1 && method == 1 && !n) return 0;
    if (size || id != 7 || method != 255) return 1;
    if (n) column[0] += 1;
    return 0;
}
