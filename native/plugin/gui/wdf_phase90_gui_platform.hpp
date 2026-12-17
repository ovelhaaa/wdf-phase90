#pragma once
/**
 * M4.3 Platform-Neutral Native Window Wrapper Interface for CLAP_EXT_GUI
 *
 * Implemented by:
 *   - `wdf_phase90_gui_platform.cpp` (Windows Win32 HWND, Linux X11 Window, Headless fallback)
 *   - `wdf_phase90_gui_macos.mm`     (macOS Cocoa NSView via Objective-C++)
 */

#include <cstdint>
#include <clap/clap.h>

#include "wdf_phase90_gui_bridge.hpp"
#include "wdf_phase90_gui_renderer.hpp"

namespace wdf_phase90_gui {

struct PlatformWindowImpl;

class WdfPhase90GuiWindow {
 public:
  explicit WdfPhase90GuiWindow(const GuiCallbacks& callbacks) noexcept;
  ~WdfPhase90GuiWindow() noexcept;

  WdfPhase90GuiWindow(const WdfPhase90GuiWindow&) = delete;
  WdfPhase90GuiWindow& operator=(const WdfPhase90GuiWindow&) = delete;

  static bool isApiSupported(const char* api, bool isFloating) noexcept;
  static bool getPreferredApi(const char** api, bool* isFloating) noexcept;

  bool create(const char* api, bool isFloating) noexcept;
  void destroy() noexcept;

  bool setScale(double scale) noexcept;
  bool getSize(uint32_t* width, uint32_t* height) const noexcept;
  bool setParent(const clap_window_t* window) noexcept;
  bool show() noexcept;
  bool hide() noexcept;

  // Periodic ~30 Hz tick invoked on the main thread (used by Linux X11 via CLAP_EXT_TIMER_SUPPORT)
  void onTimerTick() noexcept;

  WdfPhase90GuiRenderer& renderer() noexcept { return renderer_; }
  const WdfPhase90GuiRenderer& renderer() const noexcept { return renderer_; }

 private:
  WdfPhase90GuiRenderer renderer_;
  PlatformWindowImpl* impl_ = nullptr;
#if !defined(__APPLE__)
  double scale_ = 1.0;
#endif
  bool created_ = false;
  bool visible_ = false;
};

} // namespace wdf_phase90_gui
