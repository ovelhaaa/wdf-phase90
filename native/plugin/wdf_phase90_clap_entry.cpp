/**
 * Dedicated CLAP 1.2 Entry Point Source (`ENTRY_SOURCE` for `clap-wrapper` make_clapfirst_plugins)
 *
 * Kept separate from `wdf_phase90_clap.cpp` (`IMPL_TARGET`) so `clap-wrapper` can
 * statically link the plugin implementation into `.clap` and `.vst3` bundles across
 * Windows (MSVC), Linux (GCC/Clang), and macOS without dead-stripping `clap_entry`.
 */

#include <clap/clap.h>

extern "C" {

bool CLAP_ABI wdf_phase90_entry_init(const char* plugin_path);
void CLAP_ABI wdf_phase90_entry_deinit(void);
const void* CLAP_ABI wdf_phase90_entry_get_factory(const char* factory_id);

CLAP_EXPORT extern const clap_plugin_entry_t clap_entry = {
    CLAP_VERSION_INIT,
    wdf_phase90_entry_init,
    wdf_phase90_entry_deinit,
    wdf_phase90_entry_get_factory,
};

} // extern "C"
