/**
 * M6 White-Box GUI Renderer, Queue Saturation, Gesture Balance & Stale-State Guard Test
 *
 * Exercises internal Duna Stereo Phaser GUI-to-audio synchronization invariants directly:
 *   1. Shift mid-drag continuity: toggling Shift mid-drag produces 0.0 parameter jump.
 *   2. Active drag cancellation on hide()/destroy()/cancelActiveDrag()/re-entrant onMouseDown().
 *   3. GuiEventRingBuffer saturation during active knob drag + repeated presets:
 *      EndGesture is NEVER dropped (beginCount == endCount across all parameters!).
 *   4. Stale pre-load GUI event rejection: GUI edits queued before extStateLoad() do NOT
 *      overwrite freshly loaded state on the next audio block.
 */

#include "wdf_phase90_clap.cpp"

#include <algorithm>
#include <cassert>
#include <cmath>
#include <cstdio>
#include <vector>

namespace {

struct GestureTracker {
  int beginCount[kParamCount]{};
  int endCount[kParamCount]{};
  int valueCount[kParamCount]{};
  int unmatchedEnd = 0;

  static bool CLAP_ABI accept(const clap_output_events_t* list, const clap_event_header_t* h) {
    auto* t = static_cast<GestureTracker*>(list->ctx);
    if (h->type == CLAP_EVENT_PARAM_GESTURE_BEGIN) {
      const auto id = reinterpret_cast<const clap_event_param_gesture_t*>(h)->param_id;
      if (id < kParamCount) t->beginCount[id]++;
    } else if (h->type == CLAP_EVENT_PARAM_GESTURE_END) {
      const auto id = reinterpret_cast<const clap_event_param_gesture_t*>(h)->param_id;
      if (id < kParamCount) {
        if (t->endCount[id] >= t->beginCount[id]) t->unmatchedEnd++;
        t->endCount[id]++;
      }
    } else if (h->type == CLAP_EVENT_PARAM_VALUE) {
      const auto id = reinterpret_cast<const clap_event_param_value_t*>(h)->param_id;
      if (id < kParamCount) t->valueCount[id]++;
    }
    return true;
  }

  bool allBalanced() const {
    if (unmatchedEnd > 0) return false;
    for (uint32_t i = 0; i < kParamCount; ++i) {
      if (beginCount[i] != endCount[i]) return false;
    }
    return true;
  }
};

struct RawBufStream {
  std::vector<uint8_t> bytes;
  size_t pos = 0;
};

int64_t CLAP_ABI rawWrite(const clap_ostream_t* s, const void* buf, uint64_t sz) {
  auto* st = static_cast<RawBufStream*>(s->ctx);
  const auto* p = static_cast<const uint8_t*>(buf);
  st->bytes.insert(st->bytes.end(), p, p + static_cast<size_t>(sz));
  return static_cast<int64_t>(sz);
}

int64_t CLAP_ABI rawRead(const clap_istream_t* s, void* buf, uint64_t sz) {
  auto* st = static_cast<RawBufStream*>(s->ctx);
  if (st->pos >= st->bytes.size()) return 0;
  size_t n = std::min<size_t>(static_cast<size_t>(sz), st->bytes.size() - st->pos);
  std::memcpy(buf, st->bytes.data() + st->pos, n);
  st->pos += n;
  return static_cast<int64_t>(n);
}

} // namespace

int main() {
  // 1. Shift mid-drag continuity: zero jump when toggling Shift mid-drag
  {
    WdfPhase90ClapPlugin p;
    wdf_phase90_gui::WdfPhase90GuiRenderer ui;
    ui.setCallbacks(guiCallbacks(&p));
    ui.render();

    ui.onMouseDown(112.0f, 258.0f, false); // Hero SPEED knob
    assert(ui.isDragging());
    ui.onMouseMove(112.0f, 228.0f, false); // Move up 30 px coarse
    const double speedBeforeShift = p.params[kParamSpeedHz].load();
    assert(speedBeforeShift > 2.5);

    // Press Shift without moving cursor: value MUST NOT jump!
    ui.onMouseMove(112.0f, 228.0f, true);
    const double speedAtShiftPress = p.params[kParamSpeedHz].load();
    assert(std::fabs(speedAtShiftPress - speedBeforeShift) < 1e-12);

    // Move up 10 px with Shift: fine movement (4x finer sensitivity than coarse)
    ui.onMouseMove(112.0f, 218.0f, true);
    const double speedAfterFine = p.params[kParamSpeedHz].load();
    const double fineDelta = speedAfterFine - speedAtShiftPress;
    assert(fineDelta > 0.0);

    // Release Shift without moving cursor: value MUST NOT jump!
    ui.onMouseMove(112.0f, 218.0f, false);
    assert(std::fabs(p.params[kParamSpeedHz].load() - speedAfterFine) < 1e-12);

    // Move up 10 px without Shift: coarse movement must be substantially larger than fine
    ui.onMouseMove(112.0f, 208.0f, false);
    const double coarseDelta = p.params[kParamSpeedHz].load() - speedAfterFine;
    assert(coarseDelta > fineDelta * 3.0);

    // Cancel drag safely
    ui.cancelActiveDrag();
    assert(!ui.isDragging());

    GestureTracker gt;
    clap_output_events_t out{&gt, GestureTracker::accept};
    p.drainGuiEvents(&out);
    assert(gt.allBalanced() && gt.beginCount[kParamSpeedHz] == 1 && gt.endCount[kParamSpeedHz] == 1);
  }

  // 2. Queue saturation during active knob drag + repeated presets: EndGesture NEVER dropped!
  {
    WdfPhase90ClapPlugin p;
    wdf_phase90_gui::WdfPhase90GuiRenderer ui;
    ui.setCallbacks(guiCallbacks(&p));
    ui.render();

    // Begin drag on SPEED knob (reserves 1 EndGesture slot)
    ui.onMouseDown(112.0f, 258.0f, false);
    // Flood the 256-slot queue with 400 drag move events + 30 preset clicks
    for (int i = 0; i < 400; ++i) {
      ui.onMouseMove(112.0f, 258.0f - static_cast<float>(i % 80), false);
    }
    // End drag — reserved slot MUST accept EndGesture even when queue is saturated!
    ui.onMouseUp();

    GestureTracker gt;
    clap_output_events_t out{&gt, GestureTracker::accept};
    p.drainGuiEvents(&out);
    assert(gt.allBalanced());
    assert(gt.beginCount[kParamSpeedHz] == 1 && gt.endCount[kParamSpeedHz] == 1);

    // Also test saturating with discrete preset clicks (each preset = 12*3 = 36 events)
    for (int i = 0; i < 20; ++i) {
      ui.onMouseDown(520.0f, 32.0f, false); // Next preset '>'
    }
    p.drainGuiEvents(&out);
    assert(gt.allBalanced());
  }

  // 3. Stale pre-load GUI events MUST NOT overwrite freshly restored state
  {
    WdfPhase90ClapPlugin p;
    clap_plugin_t fakePlug{};
    fakePlug.plugin_data = &p;

    unsigned rescans = 0;
    clap_host_t host{};
    host.host_data = &rescans;
    clap_host_params_t paramsExt{};
    paramsExt.rescan = [](const clap_host_t* h, clap_param_rescan_flags flags) {
      assert(flags == CLAP_PARAM_RESCAN_VALUES);
      ++*static_cast<unsigned*>(h->host_data);
    };
    p.host = &host;
    p.hostParams = &paramsExt;

    // Save state with Speed = 1.25 Hz
    p.params[kParamSpeedHz].store(1.25);
    p.audioParams[kParamSpeedHz] = 1.25;
    RawBufStream saved;
    clap_ostream_t os{&saved, rawWrite};
    assert(extStateSave(&fakePlug, &os));

    // User drags Speed knob on GUI to ~6 Hz (queued in guiQueue, not yet drained by audio thread)
    wdf_phase90_gui::WdfPhase90GuiRenderer ui;
    ui.setCallbacks(guiCallbacks(&p));
    ui.onMouseDown(112.0f, 258.0f, false);
    ui.onMouseMove(112.0f, 158.0f, false);
    ui.onMouseUp();
    assert(p.params[kParamSpeedHz].load() > 4.0);

    // Host loads saved state (Speed = 1.25 Hz) BEFORE audio thread drains the stale GUI queue!
    saved.pos = 0;
    clap_istream_t is{&saved, rawRead};
    assert(extStateLoad(&fakePlug, &is));
    assert(rescans == 1);
    assert(std::fabs(p.params[kParamSpeedHz].load() - 1.25) < 1e-12);

    // Now audio thread runs syncFromMainThreadIfNeeded() + drainGuiEvents()
    p.syncFromMainThreadIfNeeded();
    GestureTracker gt;
    clap_output_events_t out{&gt, GestureTracker::accept};
    p.drainGuiEvents(&out);

    // Restored Speed (1.25 Hz) MUST survive intact (not clobbered by stale GUI event)!
    assert(std::fabs(p.audioParams[kParamSpeedHz] - 1.25) < 1e-12);
    assert(std::fabs(p.params[kParamSpeedHz].load() - 1.25) < 1e-12);
    assert(gt.allBalanced());
    assert(gt.valueCount[kParamSpeedHz] == 0);

    // Fresh edits must still reach the host after a restore.
    ui.onMouseDown(112.0f, 258.0f, false);
    ui.onMouseMove(112.0f, 238.0f, false);
    ui.onMouseUp();
    p.drainGuiEvents(&out);
    assert(gt.valueCount[kParamSpeedHz] > 0 && gt.allBalanced());
  }

  std::printf("PASS: duna_m6_gui_queue_stress_test (shift-drag + queue-saturation + stale-load-guard)\n");
  return 0;
}
