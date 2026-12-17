// Standalone offline test: access the native bridge without exporting test-only CLAP symbols.
#include "wdf_phase90_clap.cpp"
#include <cassert>

struct Sink {
  int capacity = 4;
  int count = 0;
  static bool CLAP_ABI accept(const clap_output_events_t* list, const clap_event_header_t* h) {
    auto& self = *static_cast<Sink*>(list->ctx);
    if (!self.capacity) return false;
    constexpr unsigned ids[] = {1, 2, 6, 9, 10};
    constexpr unsigned kinds[] = {CLAP_EVENT_PARAM_GESTURE_BEGIN, CLAP_EVENT_PARAM_VALUE,
                                  CLAP_EVENT_PARAM_GESTURE_END};
    const int i = self.count++;
    assert(i < 15 && h->type == kinds[i % 3]);
    if (i % 3 == 1) {
      const auto* v = reinterpret_cast<const clap_event_param_value_t*>(h);
      assert(v->param_id == ids[i/3] && v->value == (i/3 == 3 ? 0.03 : 1.0));
    } else {
      assert(reinterpret_cast<const clap_event_param_gesture_t*>(h)->param_id == ids[i/3]);
    }
    --self.capacity;
    return true;
  }
};

int main() {
  WdfPhase90ClapPlugin p;
  wdf_phase90_gui::WdfPhase90GuiRenderer ui;
  ui.setCallbacks(guiCallbacks(&p));
  // At 16 kHz the 10 kHz tick must disappear and 1 kHz must move right.
  const auto gridAt = [&](unsigned x) {
    return ui.framebuffer()[52 * ui.width() + x] == 0xff51311b;
  };
  p.sampleRate = 48000;
  ui.render();
  assert(gridAt(931) && gridAt(589));
  p.sampleRate = 16000;
  ui.render();
  assert(!gridAt(931) && !gridAt(589) && gridAt(606));
  p.sampleRate = 48000;

  for (int i=0; i<16; ++i) ui.onMouseDown(250,420,false);
  for (int i=0; i<4; ++i) ui.onMouseDown(94,447,false);
  assert(p.guiQueue.snapshot() == 252);
  ui.onMouseDown(320,420,false);
  assert(p.guiQueue.snapshot() == 252);
  for (int id : {1,2,6,9,10}) assert(p.params[id].load() == 0);
  clap_output_events_t all{};
  all.try_push = [](const clap_output_events_t*, const clap_event_header_t*) { return true; };
  p.drainGuiEvents(&all);
  for (int id : {1,2,6,9,10}) assert(p.audioParams[id] == 0);

  ui.onMouseDown(320,420,false); // wraps the ring boundary
  Sink sink;
  clap_output_events_t out{&sink, Sink::accept};
  p.drainGuiEvents(&out);
  assert(sink.count == 4 && p.audioParams[10] == 1);
  // Intervening host automation must survive retries of the old GUI value.
  clap_event_param_value_t change{};
  change.header.space_id = CLAP_CORE_EVENT_SPACE_ID;
  change.header.type = CLAP_EVENT_PARAM_VALUE;
  change.param_id = kParamJfetModel;
  change.value = 0;
  p.handleEvent(&change.header);
  p.drainGuiEvents(nullptr);
  for (int i=5;i<=15;++i) {
    sink.capacity = 1;
    p.drainGuiEvents(&out);
    assert(sink.count == i && p.audioParams[2] == 0 && p.params[2].load() == 0);
  }
  sink.capacity = 1;
  p.drainGuiEvents(&out);
  assert(sink.count == 15);
}
