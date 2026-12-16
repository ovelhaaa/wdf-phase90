/**
 * M3.8 Real-Time Performance Instrumentation Benchmark (`npm run benchmark:realtime`)
 *
 * Measures render-quantum execution timing of `RealtimePhase90Adapter` (the exact
 * DSP adapter executed inside `Phase90AudioWorkletProcessor`) across:
 *   - Sample rates: 44.1 kHz, 48 kHz, 96 kHz
 *   - Profiles: paper_reference, smooth_musical, vintage_musical
 *   - Diagnostics/scope ON vs OFF
 *   - Dynamic M3.8 scenarios: static, scope+telemetry, rapid parameter automation,
 *     repeated atomic preset switching, repeated stateful/CPU-saving bypass toggling
 *
 * Scientific Honesty Rule:
 *   - Clearly labels all timings as Node.js/V8 host-side adapter render-quantum timings.
 *   - Explicitly records real browser AudioWorklet audio-thread metrics as
 *     `pending_browser_environment` when no browser binary is installed (never fabricated).
 *   - Does NOT extrapolate host measurements to embedded MCUs.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { performance } from 'node:perf_hooks';
import { RealtimePhase90Adapter } from '../src/audio/realtimePhase90Adapter';
import { Phase90ParamId } from '../src/audio/parameterContract';
import { WDFPhase90Config } from '../src/dsp/wdfPhase90';

interface ScenarioResult {
  scenarioId: string;
  label: string;
  sampleRate: number;
  quantumSize: number;
  quantaMeasured: number;
  profile: string;
  diagnosticsEnabled: boolean;
  scopeEnabled: boolean;
  quantumBudgetMs: number;
  avgMs: number;
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  budgetUtilizationPct: number;
  quantaOverBudget: number;
}

function round4(x: number): number {
  return Math.round(x * 1e4) / 1e4;
}

function runQuantumScenario(opts: {
  scenarioId: string;
  label: string;
  sampleRate: number;
  quantumSize: number;
  quantaCount: number;
  profileLabel: string;
  config: WDFPhase90Config;
  diagnosticsEnabled: boolean;
  scopeEnabled: boolean;
  onQuantum?: (adapter: RealtimePhase90Adapter, qIdx: number) => void;
}): ScenarioResult {
  const adapter = new RealtimePhase90Adapter({
    sampleRate: opts.sampleRate,
    initialConfig: { ...opts.config, sampleRate: opts.sampleRate },
    diagnosticsEnabled: opts.diagnosticsEnabled,
    scopeEnabled: opts.scopeEnabled,
    telemetryRateHz: 20,
  });

  const inBuf = new Float32Array(opts.quantumSize);
  const outL = new Float32Array(opts.quantumSize);
  const outR = new Float32Array(opts.quantumSize);
  for (let i = 0; i < opts.quantumSize; i++) {
    inBuf[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / opts.sampleRate);
  }

  // Warmup JIT (250 quanta)
  for (let w = 0; w < 250; w++) {
    adapter.processAudioChannels([inBuf], [outL, outR]);
  }
  adapter.resetCounters();

  const timesMs = new Float64Array(opts.quantaCount);
  const budgetMs = (opts.quantumSize / opts.sampleRate) * 1000.0;
  let overBudget = 0;
  let sum = 0;
  let maxMs = 0;

  for (let q = 0; q < opts.quantaCount; q++) {
    if (opts.onQuantum) {
      opts.onQuantum(adapter, q);
    }
    const t0 = performance.now();
    const shouldPublish = adapter.processAudioChannels([inBuf], [outL, outR]);
    if (shouldPublish && (opts.diagnosticsEnabled || opts.scopeEnabled)) {
      adapter.buildTelemetrySnapshot();
      if (opts.scopeEnabled) adapter.buildScopeSnapshot();
    }
    const dt = performance.now() - t0;
    timesMs[q] = dt;
    sum += dt;
    if (dt > maxMs) maxMs = dt;
    if (dt > budgetMs) overBudget++;
  }

  timesMs.sort();
  const avgMs = sum / opts.quantaCount;
  const medianMs = timesMs[Math.floor(opts.quantaCount * 0.5)];
  const p95Ms = timesMs[Math.min(opts.quantaCount - 1, Math.floor(opts.quantaCount * 0.95))];
  const p99Ms = timesMs[Math.min(opts.quantaCount - 1, Math.floor(opts.quantaCount * 0.99))];

  return {
    scenarioId: opts.scenarioId,
    label: opts.label,
    sampleRate: opts.sampleRate,
    quantumSize: opts.quantumSize,
    quantaMeasured: opts.quantaCount,
    profile: opts.profileLabel,
    diagnosticsEnabled: opts.diagnosticsEnabled,
    scopeEnabled: opts.scopeEnabled,
    quantumBudgetMs: round4(budgetMs),
    avgMs: round4(avgMs),
    medianMs: round4(medianMs),
    p95Ms: round4(p95Ms),
    p99Ms: round4(p99Ms),
    maxMs: round4(maxMs),
    budgetUtilizationPct: round4((avgMs / budgetMs) * 100.0),
    quantaOverBudget: overBudget,
  };
}

export function runRealtimeBenchmarks() {
  const quantumSize = 128;
  const quantaCount = 2000; // ~5.33 s of audio at 48 kHz per scenario
  const scenarios: ScenarioResult[] = [];

  const sampleRates = [44100, 48000, 96000];
  const profiles: Array<{ id: string; cfg: WDFPhase90Config }> = [
    { id: 'paper_reference', cfg: { profile: 'paper_reference', jfetModel: 'paper_reference' } },
    { id: 'smooth_musical', cfg: { profile: 'paper_reference', jfetModel: 'smooth_musical' } },
    { id: 'vintage_musical', cfg: { profile: 'vintage_musical' } },
  ];

  // Matrix: Sample Rate x Profile x Diagnostics OFF/ON (48 kHz runs both OFF and ON; 44.1/96 kHz run OFF)
  for (const fs of sampleRates) {
    for (const p of profiles) {
      scenarios.push(
        runQuantumScenario({
          scenarioId: `${p.id}_${fs}_diag_off`,
          label: `${p.id} @ ${fs} Hz (Static, Diagnostics OFF)`,
          sampleRate: fs,
          quantumSize,
          quantaCount,
          profileLabel: p.id,
          config: p.cfg,
          diagnosticsEnabled: false,
          scopeEnabled: false,
        })
      );

      if (fs === 48000) {
        scenarios.push(
          runQuantumScenario({
            scenarioId: `${p.id}_${fs}_diag_on`,
            label: `${p.id} @ ${fs} Hz (Oscilloscope + 20 Hz Telemetry ON)`,
            sampleRate: fs,
            quantumSize,
            quantaCount,
            profileLabel: p.id,
            config: p.cfg,
            diagnosticsEnabled: true,
            scopeEnabled: true,
          })
        );
      }
    }
  }

  // Dynamic M3.8 interaction scenarios at 48 kHz
  scenarios.push(
    runQuantumScenario({
      scenarioId: 'rapid_param_automation_48k',
      label: 'Rapid continuous parameter automation (LFO rate + bias every quantum, 48 kHz)',
      sampleRate: 48000,
      quantumSize,
      quantaCount,
      profileLabel: 'paper_reference',
      config: { profile: 'paper_reference' },
      diagnosticsEnabled: true,
      scopeEnabled: true,
      onQuantum: (adapter, q) => {
        adapter.setParameter(Phase90ParamId.LFO_RATE_HZ, 0.5 + ((q * 7) % 100) * 0.08);
        adapter.setParameter(Phase90ParamId.LFO_BIAS_V, 3.15 + ((q * 3) % 50) * 0.004);
      },
    }),
    runQuantumScenario({
      scenarioId: 'repeated_preset_switching_48k',
      label: 'Repeated atomic preset switching (every 40 quanta, 48 kHz)',
      sampleRate: 48000,
      quantumSize,
      quantaCount,
      profileLabel: 'paper_reference<->vintage_musical',
      config: { profile: 'paper_reference' },
      diagnosticsEnabled: true,
      scopeEnabled: false,
      onQuantum: (adapter, q) => {
        if (q % 40 === 0) {
          adapter.applyPresetAtomic(
            q % 80 === 0
              ? { profile: 'paper_reference', jfetModel: 'paper_reference', speedHz: 2.0, feedbackEnabled: false }
              : { profile: 'vintage_musical', jfetModel: 'smooth_musical', speedHz: 3.5, feedbackEnabled: true, feedbackAmount: 0.35 }
          );
        }
      },
    }),
    runQuantumScenario({
      scenarioId: 'repeated_bypass_toggling_stateful_48k',
      label: 'Repeated stateful bypass toggling (every 20 quanta, 48 kHz)',
      sampleRate: 48000,
      quantumSize,
      quantaCount,
      profileLabel: 'paper_reference',
      config: { profile: 'paper_reference', feedbackEnabled: true, feedbackAmount: 0.5 },
      diagnosticsEnabled: true,
      scopeEnabled: false,
      onQuantum: (adapter, q) => {
        if (q % 20 === 0) {
          adapter.setBypass(q % 40 === 0, 'stateful');
        }
      },
    }),
    runQuantumScenario({
      scenarioId: 'repeated_bypass_toggling_cpusave_48k',
      label: 'Repeated CPU-saving bypass toggling (every 20 quanta, 48 kHz)',
      sampleRate: 48000,
      quantumSize,
      quantaCount,
      profileLabel: 'paper_reference',
      config: { profile: 'paper_reference' },
      diagnosticsEnabled: false,
      scopeEnabled: false,
      onQuantum: (adapter, q) => {
        if (q % 20 === 0) {
          adapter.setBypass(q % 40 === 0, 'cpu_saving');
        }
      },
    })
  );

  const paper48Off = scenarios.find((s) => s.scenarioId === 'paper_reference_48000_diag_off');
  const paper48On = scenarios.find((s) => s.scenarioId === 'paper_reference_48000_diag_on');
  const paper96Off = scenarios.find((s) => s.scenarioId === 'paper_reference_96000_diag_off');

  const report = {
    schemaVersion: '3.0.0',
    generatedAt: new Date().toISOString(),
    measurementScope: 'host_node_v8_realtime_adapter_quanta',
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    highlights: {
      paperRef48kDiagOffAvgMs: paper48Off?.avgMs ?? null,
      paperRef48kDiagOffBudgetPct: paper48Off?.budgetUtilizationPct ?? null,
      paperRef48kDiagOnAvgMs: paper48On?.avgMs ?? null,
      paperRef48kDiagOnBudgetPct: paper48On?.budgetUtilizationPct ?? null,
      paperRef96kDiagOffAvgMs: paper96Off?.avgMs ?? null,
      paperRef96kDiagOffBudgetPct: paper96Off?.budgetUtilizationPct ?? null,
    },
    browserAudioThreadMetrics: {
      status: 'pending_browser_environment',
      reason:
        'Headless Chromium / Playwright is not installed in this Linux container. Real browser AudioWorklet audio-thread timing, underrun counts, and main-thread DOM contention jitter MUST be captured in a real browser environment (e.g., local Chromium or GitHub Actions Playwright job) and are NOT fabricated here.',
    },
    disclaimers: [
      'Host measurements reflect Node.js/V8 execution of RealtimePhase90Adapter across 128-sample Float32 render quanta.',
      'Do NOT extrapolate Node.js/V8 host timings to embedded MCUs (ESP32-P4, ESP32-S3, STM32H743, RP2350) or desktop native C++ plugins.',
      'Real-time AudioWorklet scheduling jitter and audio-thread callback stability depend on OS audio drivers and browser audio threads.',
    ],
    scenarios,
  };

  const outPath = 'reports/m3-realtime-performance.json';
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rep = runRealtimeBenchmarks();
  console.log('=== M3.8 Real-Time Adapter Render-Quantum Benchmark (128 samples, Node Host) ===');
  for (const s of rep.scenarios) {
    console.log(
      `- ${s.scenarioId.padEnd(40)} | budget=${s.quantumBudgetMs.toFixed(3)}ms | avg=${s.avgMs.toFixed(4)}ms (${s.budgetUtilizationPct.toFixed(2)}%) | p95=${s.p95Ms.toFixed(4)}ms | p99=${s.p99Ms.toFixed(4)}ms | max=${s.maxMs.toFixed(4)}ms | over=${s.quantaOverBudget}`
    );
  }
  console.log('Browser audio-thread status:', rep.browserAudioThreadMetrics.status);
  console.log('Saved report to reports/m3-realtime-performance.json');
}
