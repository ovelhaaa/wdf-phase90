/**
 * M4.3 Native Window Backends for Windows (Win32 HWND), Linux (X11 Window),
 * and Headless Offline Verification.
 *
 * macOS (Cocoa NSView) is compiled separately via `wdf_phase90_gui_macos.mm`.
 */

#if !defined(__APPLE__)

#include "wdf_phase90_gui_platform.hpp"

#include <cmath>
#include <cstring>
#include <new>

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#elif defined(__linux__) && defined(WDF_GUI_HAS_X11)
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#endif

namespace wdf_phase90_gui {

#if defined(_WIN32)

// ---------------------------------------------------------------------------
// Windows Win32 Native Child Window Backend (HWND + StretchDIBits + SetTimer)
// ---------------------------------------------------------------------------

namespace {

constexpr wchar_t kWin32ClassName[] = L"WdfPhase90ClapGuiWindowClass_v1";
constexpr UINT_PTR kWin32TimerId = 1u;

HINSTANCE getCurrentModuleInstance() noexcept {
  HMODULE mod = nullptr;
  GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS |
                         GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                     reinterpret_cast<LPCWSTR>(&getCurrentModuleInstance), &mod);
  return mod;
}

} // namespace

struct PlatformWindowImpl {
  HWND hwnd = nullptr;
  HWND parentHwnd = nullptr;
  WdfPhase90GuiRenderer* renderer = nullptr;
  double scale = 1.0;

  void paintToDc(HDC hdc) noexcept {
    if (!renderer || !hwnd) return;
    renderer->render();
    const uint32_t* px = renderer->framebuffer();
    if (!px) return;

    RECT rc{};
    GetClientRect(hwnd, &rc);
    const int dstW = rc.right - rc.left;
    const int dstH = rc.bottom - rc.top;
    if (dstW <= 0 || dstH <= 0) return;

    BITMAPINFO bmi{};
    bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    bmi.bmiHeader.biWidth = static_cast<LONG>(kLogicalWidth);
    bmi.bmiHeader.biHeight = -static_cast<LONG>(kLogicalHeight); // Top-down DIB
    bmi.bmiHeader.biPlanes = 1;
    bmi.bmiHeader.biBitCount = 32;
    bmi.bmiHeader.biCompression = BI_RGB;

    SetStretchBltMode(hdc, HALFTONE);
    StretchDIBits(hdc, 0, 0, dstW, dstH, 0, 0, static_cast<int>(kLogicalWidth),
                  static_cast<int>(kLogicalHeight), px, &bmi, DIB_RGB_COLORS, SRCCOPY);
  }

  float toLogicalX(LPARAM lp) const noexcept {
    const int16_t rawX = static_cast<int16_t>(lp & 0xFFFF);
    if (hwnd) {
      RECT rc{};
      if (GetClientRect(hwnd, &rc) && (rc.right - rc.left) > 0) {
        return static_cast<float>(static_cast<double>(rawX) * static_cast<double>(kLogicalWidth) /
                                  static_cast<double>(rc.right - rc.left));
      }
    }
    return static_cast<float>(static_cast<double>(rawX) / (scale > 0.1 ? scale : 1.0));
  }

  float toLogicalY(LPARAM lp) const noexcept {
    const int16_t rawY = static_cast<int16_t>((lp >> 16) & 0xFFFF);
    if (hwnd) {
      RECT rc{};
      if (GetClientRect(hwnd, &rc) && (rc.bottom - rc.top) > 0) {
        return static_cast<float>(static_cast<double>(rawY) * static_cast<double>(kLogicalHeight) /
                                  static_cast<double>(rc.bottom - rc.top));
      }
    }
    return static_cast<float>(static_cast<double>(rawY) / (scale > 0.1 ? scale : 1.0));
  }

  static LRESULT CALLBACK wndProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    PlatformWindowImpl* self = nullptr;
    if (msg == WM_NCCREATE) {
      const auto* cs = reinterpret_cast<const CREATESTRUCTW*>(lp);
      self = static_cast<PlatformWindowImpl*>(cs->lpCreateParams);
      SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
    } else {
      self = reinterpret_cast<PlatformWindowImpl*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
    }

    if (!self || !self->renderer) {
      return DefWindowProcW(hwnd, msg, wp, lp);
    }

    switch (msg) {
      case WM_ERASEBKGND:
        return 1;
      case WM_PAINT: {
        PAINTSTRUCT ps{};
        HDC hdc = BeginPaint(hwnd, &ps);
        self->paintToDc(hdc);
        EndPaint(hwnd, &ps);
        return 0;
      }
      case WM_TIMER:
        if (wp == kWin32TimerId) {
          InvalidateRect(hwnd, nullptr, FALSE);
        }
        return 0;
      case WM_LBUTTONDOWN: {
        SetFocus(hwnd);
        SetCapture(hwnd);
        self->renderer->onMouseDown(self->toLogicalX(lp), self->toLogicalY(lp), false);
        InvalidateRect(hwnd, nullptr, FALSE);
        return 0;
      }
      case WM_LBUTTONDBLCLK: {
        if (GetCapture() == hwnd) {
          ReleaseCapture();
        }
        self->renderer->onMouseDown(self->toLogicalX(lp), self->toLogicalY(lp), true);
        InvalidateRect(hwnd, nullptr, FALSE);
        return 0;
      }
      case WM_MOUSEMOVE: {
        const bool shift = (wp & MK_SHIFT) != 0;
        const int32_t prevHover = self->renderer->hoverKnobIndex();
        const bool wasDragging = self->renderer->isDragging();
        if (wasDragging && (wp & MK_LBUTTON) == 0) {
          if (GetCapture() == hwnd) ReleaseCapture();
          self->renderer->onMouseUp();
          InvalidateRect(hwnd, nullptr, FALSE);
          return 0;
        }
        self->renderer->onMouseMove(self->toLogicalX(lp), self->toLogicalY(lp), shift);
        if (wasDragging || self->renderer->isDragging() || self->renderer->hoverKnobIndex() != prevHover) {
          InvalidateRect(hwnd, nullptr, FALSE);
        }
        return 0;
      }
      case WM_LBUTTONUP: {
        if (GetCapture() == hwnd) {
          ReleaseCapture();
        }
        self->renderer->onMouseUp();
        InvalidateRect(hwnd, nullptr, FALSE);
        return 0;
      }
      case WM_CAPTURECHANGED:
      case WM_CANCELMODE:
      case WM_KILLFOCUS: {
        if (msg != WM_CAPTURECHANGED && GetCapture() == hwnd) {
          ReleaseCapture();
        }
        if (self->renderer->isDragging()) {
          self->renderer->onMouseUp();
          InvalidateRect(hwnd, nullptr, FALSE);
        }
        return 0;
      }
      case WM_MOUSEWHEEL: {
        POINT pt{};
        pt.x = static_cast<int16_t>(lp & 0xFFFF);
        pt.y = static_cast<int16_t>((lp >> 16) & 0xFFFF);
        ScreenToClient(hwnd, &pt);
        RECT rc{};
        float lx = 0.0f, ly = 0.0f;
        if (GetClientRect(hwnd, &rc) && (rc.right - rc.left) > 0 && (rc.bottom - rc.top) > 0) {
          lx = static_cast<float>(static_cast<double>(pt.x) * static_cast<double>(kLogicalWidth) /
                                  static_cast<double>(rc.right - rc.left));
          ly = static_cast<float>(static_cast<double>(pt.y) * static_cast<double>(kLogicalHeight) /
                                  static_cast<double>(rc.bottom - rc.top));
        } else {
          lx = static_cast<float>(static_cast<double>(pt.x) / (self->scale > 0.1 ? self->scale : 1.0));
          ly = static_cast<float>(static_cast<double>(pt.y) / (self->scale > 0.1 ? self->scale : 1.0));
        }
        const int16_t wheelDelta = static_cast<int16_t>((wp >> 16) & 0xFFFF);
        const float steps = static_cast<float>(wheelDelta) / 120.0f;
        const bool shift = (GET_KEYSTATE_WPARAM(wp) & MK_SHIFT) != 0;
        self->renderer->onMouseWheel(lx, ly, steps, shift);
        InvalidateRect(hwnd, nullptr, FALSE);
        return 0;
      }
      default:
        return DefWindowProcW(hwnd, msg, wp, lp);
    }
  }
};

WdfPhase90GuiWindow::WdfPhase90GuiWindow(const GuiCallbacks& callbacks) noexcept {
  renderer_.setCallbacks(callbacks);
}

WdfPhase90GuiWindow::~WdfPhase90GuiWindow() noexcept { destroy(); }

bool WdfPhase90GuiWindow::isApiSupported(const char* api, bool isFloating) noexcept {
  return !isFloating && api != nullptr && std::strcmp(api, CLAP_WINDOW_API_WIN32) == 0;
}

bool WdfPhase90GuiWindow::getPreferredApi(const char** api, bool* isFloating) noexcept {
  if (!api || !isFloating) return false;
  *api = CLAP_WINDOW_API_WIN32;
  *isFloating = false;
  return true;
}

bool WdfPhase90GuiWindow::create(const char* api, bool isFloating) noexcept {
  if (!isApiSupported(api, isFloating)) return false;
  destroy();

  HINSTANCE hInst = getCurrentModuleInstance();
  WNDCLASSEXW wc{};
  if (!GetClassInfoExW(hInst, kWin32ClassName, &wc)) {
    wc.cbSize = sizeof(WNDCLASSEXW);
    wc.style = CS_DBLCLKS | CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = PlatformWindowImpl::wndProc;
    wc.hInstance = hInst;
    wc.hCursor = LoadCursorW(nullptr, MAKEINTRESOURCEW(32512)); // IDC_ARROW
    wc.lpszClassName = kWin32ClassName;
    RegisterClassExW(&wc);
  }

  impl_ = new (std::nothrow) PlatformWindowImpl();
  if (!impl_) return false;
  impl_->renderer = &renderer_;
  impl_->scale = scale_;
  created_ = true;
  renderer_.render();
  return true;
}

void WdfPhase90GuiWindow::destroy() noexcept {
  renderer_.cancelActiveDrag();
  if (impl_) {
    if (impl_->hwnd) {
      if (GetCapture() == impl_->hwnd) ReleaseCapture();
      KillTimer(impl_->hwnd, kWin32TimerId);
      DestroyWindow(impl_->hwnd);
      impl_->hwnd = nullptr;
    }
    delete impl_;
    impl_ = nullptr;
  }
  created_ = false;
  visible_ = false;
}

bool WdfPhase90GuiWindow::setScale(double scale) noexcept {
  if (!std::isfinite(scale) || scale < 0.5 || scale > 4.0) return false;
  scale_ = scale;
  if (impl_) {
    impl_->scale = scale_;
    if (impl_->hwnd) {
      uint32_t w = 0, h = 0;
      getSize(&w, &h);
      SetWindowPos(impl_->hwnd, nullptr, 0, 0, static_cast<int>(w), static_cast<int>(h),
                   SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
      InvalidateRect(impl_->hwnd, nullptr, FALSE);
    }
  }
  return true;
}

bool WdfPhase90GuiWindow::getSize(uint32_t* width, uint32_t* height) const noexcept {
  if (!width || !height) return false;
  *width = static_cast<uint32_t>(std::llround(static_cast<double>(kLogicalWidth) * scale_));
  *height = static_cast<uint32_t>(std::llround(static_cast<double>(kLogicalHeight) * scale_));
  return true;
}

bool WdfPhase90GuiWindow::setParent(const clap_window_t* window) noexcept {
  if (!created_ || !impl_ || !window || !window->win32) return false;
  HWND parent = static_cast<HWND>(window->win32);
  impl_->parentHwnd = parent;

  uint32_t w = 0, h = 0;
  getSize(&w, &h);

  if (impl_->hwnd) {
    SetParent(impl_->hwnd, parent);
    SetWindowPos(impl_->hwnd, nullptr, 0, 0, static_cast<int>(w), static_cast<int>(h),
                 SWP_NOZORDER | SWP_NOACTIVATE);
  } else {
    HINSTANCE hInst = getCurrentModuleInstance();
    impl_->hwnd = CreateWindowExW(0, kWin32ClassName, L"Duna Stereo Phaser",
                                  WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS, 0, 0,
                                  static_cast<int>(w), static_cast<int>(h), parent, nullptr, hInst,
                                  impl_);
    if (!impl_->hwnd) return false;
    SetTimer(impl_->hwnd, kWin32TimerId, 33u, nullptr);
  }
  visible_ = true;
  InvalidateRect(impl_->hwnd, nullptr, FALSE);
  return true;
}

bool WdfPhase90GuiWindow::show() noexcept {
  visible_ = created_;
  if (impl_ && impl_->hwnd && visible_) {
    ShowWindow(impl_->hwnd, SW_SHOWNA);
    SetTimer(impl_->hwnd, kWin32TimerId, 33u, nullptr);
    InvalidateRect(impl_->hwnd, nullptr, FALSE);
  }
  return created_;
}

bool WdfPhase90GuiWindow::hide() noexcept {
  visible_ = false;
  renderer_.cancelActiveDrag();
  if (impl_ && impl_->hwnd) {
    if (GetCapture() == impl_->hwnd) ReleaseCapture();
    KillTimer(impl_->hwnd, kWin32TimerId);
    ShowWindow(impl_->hwnd, SW_HIDE);
  }
  return created_;
}

void WdfPhase90GuiWindow::onTimerTick() noexcept {
  if (impl_ && impl_->hwnd && visible_) {
    InvalidateRect(impl_->hwnd, nullptr, FALSE);
  }
}

#elif defined(__linux__) && defined(WDF_GUI_HAS_X11)

// ---------------------------------------------------------------------------
// Linux X11 Native Child Window Backend (Xlib + XPutImage + Host Timer Tick)
// ---------------------------------------------------------------------------

struct PlatformWindowImpl {
  Display* display = nullptr;
  Window window = 0;
  GC gc = nullptr;
  XImage* xImage = nullptr;
  WdfPhase90GuiRenderer* renderer = nullptr;
  double scale = 1.0;

  Time lastClickTime = 0;
  int lastClickX = 0;
  int lastClickY = 0;

  void blit() noexcept {
    if (!display || !window || !gc || !renderer) return;
    renderer->render();
    const uint32_t* px = renderer->framebuffer();
    if (!px) return;

    if (!xImage) {
      const int screen = DefaultScreen(display);
      Visual* visual = DefaultVisual(display, screen);
      const unsigned int depth = static_cast<unsigned int>(DefaultDepth(display, screen));
      xImage = XCreateImage(display, visual, depth, ZPixmap, 0,
                            reinterpret_cast<char*>(const_cast<uint32_t*>(px)),
                            kLogicalWidth, kLogicalHeight, 32, 0);
      if (xImage) {
        if (xImage->bits_per_pixel != 32) {
          xImage->data = nullptr;
          XDestroyImage(xImage);
          xImage = nullptr;
        } else {
          xImage->byte_order = LSBFirst;
        }
      }
    }
    if (xImage) {
      xImage->data = reinterpret_cast<char*>(const_cast<uint32_t*>(px));
      XPutImage(display, window, gc, xImage, 0, 0, 0, 0, kLogicalWidth, kLogicalHeight);
      XFlush(display);
    }
  }

  bool pumpEvents() noexcept {
    if (!display || !window || !renderer) return false;
    bool needsRedraw = false;
    while (XPending(display) > 0) {
      XEvent ev{};
      XNextEvent(display, &ev);
      if (ev.xany.window != window) continue;

      switch (ev.type) {
        case Expose:
          needsRedraw = true;
          break;
        case FocusOut:
          if (renderer->isDragging()) {
            renderer->cancelActiveDrag();
            needsRedraw = true;
          }
          break;
        case ButtonPress: {
          const float lx = static_cast<float>(ev.xbutton.x);
          const float ly = static_cast<float>(ev.xbutton.y);
          const bool shift = (ev.xbutton.state & ShiftMask) != 0;
          if (ev.xbutton.button == Button1) {
            const Time dt = ev.xbutton.time - lastClickTime;
            const int dx = ev.xbutton.x - lastClickX;
            const int dy = ev.xbutton.y - lastClickY;
            const bool isDbl = (dt <= 350u && (dx * dx + dy * dy) <= 36);
            lastClickTime = isDbl ? 0 : ev.xbutton.time;
            lastClickX = ev.xbutton.x;
            lastClickY = ev.xbutton.y;
            renderer->onMouseDown(lx, ly, isDbl);
            needsRedraw = true;
          } else if (ev.xbutton.button == Button4) {
            renderer->onMouseWheel(lx, ly, 1.0f, shift);
            needsRedraw = true;
          } else if (ev.xbutton.button == Button5) {
            renderer->onMouseWheel(lx, ly, -1.0f, shift);
            needsRedraw = true;
          }
          break;
        }
        case MotionNotify: {
          const float lx = static_cast<float>(ev.xmotion.x);
          const float ly = static_cast<float>(ev.xmotion.y);
          const bool shift = (ev.xmotion.state & ShiftMask) != 0;
          if (renderer->isDragging() && (ev.xmotion.state & Button1Mask) == 0) {
            renderer->cancelActiveDrag();
            needsRedraw = true;
            break;
          }
          const int32_t prevHover = renderer->hoverKnobIndex();
          const bool wasDrag = renderer->isDragging();
          renderer->onMouseMove(lx, ly, shift);
          if (wasDrag || renderer->isDragging() || renderer->hoverKnobIndex() != prevHover) {
            needsRedraw = true;
          }
          break;
        }
        case ButtonRelease:
          if (ev.xbutton.button == Button1) {
            renderer->onMouseUp();
            needsRedraw = true;
          }
          break;
        default:
          break;
      }
    }
    if (needsRedraw) {
      blit();
      return true;
    }
    return false;
  }
};

WdfPhase90GuiWindow::WdfPhase90GuiWindow(const GuiCallbacks& callbacks) noexcept {
  renderer_.setCallbacks(callbacks);
}

WdfPhase90GuiWindow::~WdfPhase90GuiWindow() noexcept { destroy(); }

bool WdfPhase90GuiWindow::isApiSupported(const char* api, bool isFloating) noexcept {
  return !isFloating && api != nullptr && std::strcmp(api, CLAP_WINDOW_API_X11) == 0;
}

bool WdfPhase90GuiWindow::getPreferredApi(const char** api, bool* isFloating) noexcept {
  if (!api || !isFloating) return false;
  *api = CLAP_WINDOW_API_X11;
  *isFloating = false;
  return true;
}

bool WdfPhase90GuiWindow::create(const char* api, bool isFloating) noexcept {
  if (!isApiSupported(api, isFloating)) return false;
  destroy();
  impl_ = new (std::nothrow) PlatformWindowImpl();
  if (!impl_) return false;
  impl_->renderer = &renderer_;
  impl_->scale = 1.0;
  created_ = true;
  renderer_.render();
  return true;
}

void WdfPhase90GuiWindow::destroy() noexcept {
  renderer_.cancelActiveDrag();
  if (impl_) {
    if (impl_->xImage) {
      impl_->xImage->data = nullptr; // Pixel memory owned by WdfPhase90GuiRenderer
      XDestroyImage(impl_->xImage);
      impl_->xImage = nullptr;
    }
    if (impl_->display) {
      if (impl_->gc) {
        XFreeGC(impl_->display, impl_->gc);
        impl_->gc = nullptr;
      }
      if (impl_->window) {
        XDestroyWindow(impl_->display, impl_->window);
        impl_->window = 0;
      }
      XCloseDisplay(impl_->display);
      impl_->display = nullptr;
    }
    delete impl_;
    impl_ = nullptr;
  }
  created_ = false;
  visible_ = false;
}

bool WdfPhase90GuiWindow::setScale(double /*scale*/) noexcept {
  // X11 renders a fixed 1:1 960x500 logical pixel buffer; report false per CLAP spec.
  scale_ = 1.0;
  return false;
}

bool WdfPhase90GuiWindow::getSize(uint32_t* width, uint32_t* height) const noexcept {
  if (!width || !height) return false;
  *width = kLogicalWidth;
  *height = kLogicalHeight;
  return true;
}

bool WdfPhase90GuiWindow::setParent(const clap_window_t* window) noexcept {
  if (!created_ || !impl_ || !window || window->x11 == 0ul) return false;
  if (!impl_->display) {
    impl_->display = XOpenDisplay(nullptr);
    if (!impl_->display) return false;
  }
  const Window parent = static_cast<Window>(window->x11);
  if (impl_->window) {
    XReparentWindow(impl_->display, impl_->window, parent, 0, 0);
  } else {
    impl_->window = XCreateSimpleWindow(impl_->display, parent, 0, 0, kLogicalWidth, kLogicalHeight,
                                        0, 0, 0);
    if (!impl_->window) return false;
    XSelectInput(impl_->display, impl_->window,
                 ExposureMask | ButtonPressMask | ButtonReleaseMask | PointerMotionMask |
                     FocusChangeMask);
    impl_->gc = XCreateGC(impl_->display, impl_->window, 0, nullptr);
  }
  XMapWindow(impl_->display, impl_->window);
  visible_ = true;
  impl_->blit();
  return true;
}

bool WdfPhase90GuiWindow::show() noexcept {
  visible_ = created_;
  if (impl_ && impl_->display && impl_->window && visible_) {
    XMapWindow(impl_->display, impl_->window);
    impl_->blit();
  }
  return created_;
}

bool WdfPhase90GuiWindow::hide() noexcept {
  visible_ = false;
  renderer_.cancelActiveDrag();
  if (impl_ && impl_->display && impl_->window) {
    XUnmapWindow(impl_->display, impl_->window);
    XFlush(impl_->display);
  }
  return created_;
}

void WdfPhase90GuiWindow::onTimerTick() noexcept {
  if (impl_ && impl_->display && impl_->window && visible_) {
    if (!impl_->pumpEvents()) {
      impl_->blit();
    }
  }
}

#else

// ---------------------------------------------------------------------------
// Headless Software Renderer Fallback (for Offline Container CI Verification)
// ---------------------------------------------------------------------------

struct PlatformWindowImpl {
  int dummy = 0;
};

WdfPhase90GuiWindow::WdfPhase90GuiWindow(const GuiCallbacks& callbacks) noexcept {
  renderer_.setCallbacks(callbacks);
}

WdfPhase90GuiWindow::~WdfPhase90GuiWindow() noexcept { destroy(); }

bool WdfPhase90GuiWindow::isApiSupported(const char* api, bool isFloating) noexcept {
  return !isFloating && api != nullptr && std::strcmp(api, CLAP_WINDOW_API_X11) == 0;
}

bool WdfPhase90GuiWindow::getPreferredApi(const char** api, bool* isFloating) noexcept {
  if (!api || !isFloating) return false;
  *api = CLAP_WINDOW_API_X11;
  *isFloating = false;
  return true;
}

bool WdfPhase90GuiWindow::create(const char* api, bool isFloating) noexcept {
  if (!isApiSupported(api, isFloating)) return false;
  created_ = true;
  renderer_.render();
  return true;
}

void WdfPhase90GuiWindow::destroy() noexcept {
  renderer_.cancelActiveDrag();
  created_ = false;
  visible_ = false;
}

bool WdfPhase90GuiWindow::setScale(double scale) noexcept {
  if (!std::isfinite(scale) || scale < 0.5 || scale > 4.0) return false;
  scale_ = scale;
  return true;
}

bool WdfPhase90GuiWindow::getSize(uint32_t* width, uint32_t* height) const noexcept {
  if (!width || !height) return false;
  *width = static_cast<uint32_t>(std::llround(static_cast<double>(kLogicalWidth) * scale_));
  *height = static_cast<uint32_t>(std::llround(static_cast<double>(kLogicalHeight) * scale_));
  return true;
}

bool WdfPhase90GuiWindow::setParent(const clap_window_t* /*window*/) noexcept {
  return created_;
}

bool WdfPhase90GuiWindow::show() noexcept {
  visible_ = created_;
  if (visible_) renderer_.render();
  return created_;
}

bool WdfPhase90GuiWindow::hide() noexcept {
  visible_ = false;
  renderer_.cancelActiveDrag();
  return created_;
}

void WdfPhase90GuiWindow::onTimerTick() noexcept {
  if (created_ && visible_) {
    renderer_.render();
  }
}

#endif

} // namespace wdf_phase90_gui

#endif // !defined(__APPLE__)
