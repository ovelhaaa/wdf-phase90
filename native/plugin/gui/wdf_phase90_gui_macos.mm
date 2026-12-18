/**
 * M4.3 macOS Native Cocoa NSView GUI Backend for CLAP_EXT_GUI
 *
 * Embeds a flipped NSView into the DAW host's `window->cocoa` NSView*,
 * blits the 32-bit BGRA software canvas via `CGImageCreate` + `CGContextDrawImage`
 * at 30 Hz via `NSTimer`, and forwards mouse drag, double-click reset, Shift fine
 * adjust, and scroll wheel events to `WdfPhase90GuiRenderer`.
 */

#if defined(__APPLE__)

#import <Cocoa/Cocoa.h>
#import <CoreGraphics/CoreGraphics.h>

#include <cmath>
#include <cstring>
#include <new>

#include "wdf_phase90_gui_platform.hpp"

@interface WdfPhase90GuiNSView : NSView {
 @public
  wdf_phase90_gui::WdfPhase90GuiRenderer* renderer_;
  NSTimer* refreshTimer_;
}
- (void)startRefreshTimer;
- (void)stopRefreshTimer;
- (void)onRefreshTimer:(NSTimer*)timer;
@end

@implementation WdfPhase90GuiNSView

- (BOOL)isFlipped {
  return YES;
}

- (BOOL)acceptsFirstResponder {
  return YES;
}

- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}

- (void)startRefreshTimer {
  [self stopRefreshTimer];
  refreshTimer_ = [NSTimer scheduledTimerWithTimeInterval:(1.0 / 30.0)
                                                   target:self
                                                 selector:@selector(onRefreshTimer:)
                                                 userInfo:nil
                                                  repeats:YES];
#if !__has_feature(objc_arc)
  [refreshTimer_ retain];
#endif
}

- (void)stopRefreshTimer {
  if (refreshTimer_ != nil) {
    [refreshTimer_ invalidate];
#if !__has_feature(objc_arc)
    [refreshTimer_ release];
#endif
    refreshTimer_ = nil;
  }
}

- (void)onRefreshTimer:(NSTimer*)timer {
  (void)timer;
  [self setNeedsDisplay:YES];
}

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  if (!renderer_) return;
  renderer_->render();
  const uint32_t* px = renderer_->framebuffer();
  if (!px) return;

  CGContextRef ctx = [[NSGraphicsContext currentContext] CGContext];
  if (!ctx) return;

  const size_t w = wdf_phase90_gui::kLogicalWidth;
  const size_t h = wdf_phase90_gui::kLogicalHeight;
  const size_t bytesPerRow = w * 4u;
  const size_t totalBytes = bytesPerRow * h;

  CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
  CGDataProviderRef provider = CGDataProviderCreateWithData(nullptr, px, totalBytes, nullptr);
  // Renderer pixels are little-endian 0xAARRGGBB = [B, G, R, A] -> 32Little + NoneSkipFirst
  const CGBitmapInfo bitmapInfo =
      static_cast<CGBitmapInfo>(kCGBitmapByteOrder32Little) |
      static_cast<CGBitmapInfo>(kCGImageAlphaNoneSkipFirst);
  CGImageRef img = CGImageCreate(w, h, 8, 32, bytesPerRow, cs, bitmapInfo, provider, nullptr,
                                 false, kCGRenderingIntentDefault);

  if (img) {
    // Undo isFlipped vertical inversion when drawing CGImage
    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, 0.0, self.bounds.size.height);
    CGContextScaleCTM(ctx, 1.0, -1.0);
    CGContextDrawImage(ctx, CGRectMake(0.0, 0.0, self.bounds.size.width, self.bounds.size.height),
                       img);
    CGContextRestoreGState(ctx);
    CGImageRelease(img);
  }
  CGDataProviderRelease(provider);
  CGColorSpaceRelease(cs);
}

- (NSPoint)toLogicalPoint:(NSEvent*)event {
  const NSPoint pt = [self convertPoint:[event locationInWindow] fromView:nil];
  const CGFloat bw = self.bounds.size.width;
  const CGFloat bh = self.bounds.size.height;
  if (bw > 1.0 && bh > 1.0) {
    return NSMakePoint(pt.x * static_cast<CGFloat>(wdf_phase90_gui::kLogicalWidth) / bw,
                       pt.y * static_cast<CGFloat>(wdf_phase90_gui::kLogicalHeight) / bh);
  }
  return pt;
}

- (BOOL)resignFirstResponder {
  if (renderer_ && renderer_->isDragging()) {
    renderer_->cancelActiveDrag();
    [self setNeedsDisplay:YES];
  }
  return [super resignFirstResponder];
}

- (void)viewWillMoveToWindow:(NSWindow*)newWindow {
  if (newWindow == nil && renderer_ && renderer_->isDragging()) {
    renderer_->cancelActiveDrag();
  }
  [super viewWillMoveToWindow:newWindow];
}

- (void)mouseDown:(NSEvent*)event {
  if (!renderer_) return;
  const NSPoint pt = [self toLogicalPoint:event];
  const bool isDbl = ([event clickCount] >= 2);
  renderer_->onMouseDown(static_cast<float>(pt.x), static_cast<float>(pt.y), isDbl);
  [self setNeedsDisplay:YES];
}

- (void)mouseDragged:(NSEvent*)event {
  if (!renderer_) return;
  const NSPoint pt = [self toLogicalPoint:event];
  const bool shift = (([event modifierFlags] & NSEventModifierFlagShift) != 0);
  renderer_->onMouseMove(static_cast<float>(pt.x), static_cast<float>(pt.y), shift);
  [self setNeedsDisplay:YES];
}

- (void)mouseMoved:(NSEvent*)event {
  if (!renderer_) return;
  const NSPoint pt = [self toLogicalPoint:event];
  const bool shift = (([event modifierFlags] & NSEventModifierFlagShift) != 0);
  const int32_t prevHover = renderer_->hoverKnobIndex();
  renderer_->onMouseMove(static_cast<float>(pt.x), static_cast<float>(pt.y), shift);
  if (renderer_->isDragging() || renderer_->hoverKnobIndex() != prevHover) {
    [self setNeedsDisplay:YES];
  }
}

- (void)mouseUp:(NSEvent*)event {
  (void)event;
  if (!renderer_) return;
  renderer_->onMouseUp();
  [self setNeedsDisplay:YES];
}

- (void)scrollWheel:(NSEvent*)event {
  if (!renderer_) return;
  const NSPoint pt = [self toLogicalPoint:event];
  const bool shift = (([event modifierFlags] & NSEventModifierFlagShift) != 0);
  const float delta = static_cast<float>([event scrollingDeltaY]) *
                      ([event hasPreciseScrollingDeltas] ? 0.05f : 1.0f);
  renderer_->onMouseWheel(static_cast<float>(pt.x), static_cast<float>(pt.y), delta, shift);
  [self setNeedsDisplay:YES];
}

@end

namespace wdf_phase90_gui {

struct PlatformWindowImpl {
  WdfPhase90GuiNSView* view = nil;
};

WdfPhase90GuiWindow::WdfPhase90GuiWindow(const GuiCallbacks& callbacks) noexcept {
  renderer_.setCallbacks(callbacks);
}

WdfPhase90GuiWindow::~WdfPhase90GuiWindow() noexcept { destroy(); }

bool WdfPhase90GuiWindow::isApiSupported(const char* api, bool isFloating) noexcept {
  return !isFloating && api != nullptr && std::strcmp(api, CLAP_WINDOW_API_COCOA) == 0;
}

bool WdfPhase90GuiWindow::getPreferredApi(const char** api, bool* isFloating) noexcept {
  if (!api || !isFloating) return false;
  *api = CLAP_WINDOW_API_COCOA;
  *isFloating = false;
  return true;
}

bool WdfPhase90GuiWindow::create(const char* api, bool isFloating) noexcept {
  if (!isApiSupported(api, isFloating)) return false;
  destroy();
  impl_ = new (std::nothrow) PlatformWindowImpl();
  if (!impl_) return false;

  NSRect frame = NSMakeRect(0.0, 0.0, static_cast<CGFloat>(kLogicalWidth),
                            static_cast<CGFloat>(kLogicalHeight));
  impl_->view = [[WdfPhase90GuiNSView alloc] initWithFrame:frame];
  if (!impl_->view) {
    delete impl_;
    impl_ = nullptr;
    return false;
  }
  impl_->view->renderer_ = &renderer_;
  impl_->view->refreshTimer_ = nil;
  created_ = true;
  renderer_.render();
  return true;
}

void WdfPhase90GuiWindow::destroy() noexcept {
  renderer_.cancelActiveDrag();
  if (impl_) {
    if (impl_->view != nil) {
      [impl_->view stopRefreshTimer];
      [impl_->view removeFromSuperview];
      impl_->view->renderer_ = nullptr;
#if !__has_feature(objc_arc)
      [impl_->view release];
#endif
      impl_->view = nil;
    }
    delete impl_;
    impl_ = nullptr;
  }
  created_ = false;
  visible_ = false;
}

bool WdfPhase90GuiWindow::setScale(double /*scale*/) noexcept {
  // On macOS Cocoa, AppKit manages Retina backing scale automatically in points.
  return false;
}

bool WdfPhase90GuiWindow::getSize(uint32_t* width, uint32_t* height) const noexcept {
  if (!width || !height) return false;
  *width = kLogicalWidth;
  *height = kLogicalHeight;
  return true;
}

bool WdfPhase90GuiWindow::setParent(const clap_window_t* window) noexcept {
  if (!created_ || !impl_ || !impl_->view || !window || !window->cocoa) return false;
#if __has_feature(objc_arc)
  NSView* parentView = (__bridge NSView*)window->cocoa;
#else
  NSView* parentView = static_cast<NSView*>(window->cocoa);
#endif
  [impl_->view removeFromSuperview];
  [impl_->view setFrame:NSMakeRect(0.0, 0.0, static_cast<CGFloat>(kLogicalWidth),
                                   static_cast<CGFloat>(kLogicalHeight))];
  [parentView addSubview:impl_->view];
  [impl_->view startRefreshTimer];
  visible_ = true;
  [impl_->view setNeedsDisplay:YES];
  return true;
}

bool WdfPhase90GuiWindow::show() noexcept {
  visible_ = created_;
  if (impl_ && impl_->view) {
    [impl_->view setHidden:NO];
    [impl_->view startRefreshTimer];
    [impl_->view setNeedsDisplay:YES];
  }
  return created_;
}

bool WdfPhase90GuiWindow::hide() noexcept {
  visible_ = false;
  renderer_.cancelActiveDrag();
  if (impl_ && impl_->view) {
    [impl_->view stopRefreshTimer];
    [impl_->view setHidden:YES];
  }
  return created_;
}

void WdfPhase90GuiWindow::onTimerTick() noexcept {
  if (impl_ && impl_->view && visible_) {
    [impl_->view setNeedsDisplay:YES];
  }
}

} // namespace wdf_phase90_gui

#endif // defined(__APPLE__)
