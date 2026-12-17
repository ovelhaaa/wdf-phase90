/**
 * M3.11 / Phase-1 Live Browser AudioWorklet Verification via Playwright + Chromium
 * (`npm run test:browser:live`)
 *
 * Serves the production `dist/` bundle over a local ephemeral HTTP server (both at
 * root `/` and at a GitHub-Pages-style subpath `/wdf-phase90/`), launches headless
 * Chromium with Web Audio enabled, and verifies:
 *   1. Production app boots without uncaught page errors or broken asset URLs at
 *      both `/` and `/wdf-phase90/`.
 *   2. `AudioWorkletNode('wdf-phase90-processor')` loads the compiled ES bundle via
 *      `audioWorklet.addModule()`, runs on Chromium's real audio thread, processes
 *      live render quanta with `nonFiniteOutputCount === 0` and `processorErrorCount === 0`,
 *      handles `setParam`, `applyPresetAtomic`, and `setBypass`, and reports real
 *      browser `WorkletTimingStats` (avg, p95, p99, max ms, budget utilization, over-budget count).
 *   3. `OfflineAudioContext` + compiled `Phase90AudioWorkletProcessor` renders deterministic
 *      non-silent finite audio through the exact bundled worklet module.
 *
 * If Playwright or Chromium is NOT installed in the local environment, exits cleanly
 * (unless `--require-browser` is passed) and writes an explicit `pending_playwright_or_browser`
 * status report — NEVER faking browser audio-thread results.
 */

import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize } from 'node:path';
import { pathToFileURL } from 'node:url';

interface LiveWorkletMetrics {
  sampleRate: number;
  framesProcessed: number;
  quantaMeasured: number;
  quantumBudgetMs: number;
  avgMs: number;
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  budgetUtilizationPct: number;
  quantaOverBudget: number;
  timingAvailable: boolean;
  nonFiniteInputCount: number;
  nonFiniteOutputCount: number;
  processorErrorCount: number;
  outputPeakAbs: number;
  outputRms: number;
  telemetryEventsReceived: number;
  scopeEventsReceived: number;
  bypassTransitionObserved: boolean;
  presetSwitchObserved: boolean;
}

interface OfflineWorkletCheck {
  sampleRate: number;
  renderedFrames: number;
  peakAbs: number;
  rms: number;
  nonFiniteCount: number;
  passed: boolean;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
};

function startDistServer(distRoot: string): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  return new Promise((resolve, reject) => {
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const rawUrl = (req.url || '/').split('?')[0];
      // Support both root `/` and simulated GitHub Pages subpath `/wdf-phase90/`
      let relPath = rawUrl;
      if (relPath === '/wdf-phase90') {
        res.writeHead(302, { Location: '/wdf-phase90/' });
        res.end();
        return;
      }
      if (relPath.startsWith('/wdf-phase90/')) {
        relPath = relPath.slice('/wdf-phase90'.length);
      }
      if (relPath === '/' || relPath === '') {
        relPath = '/index.html';
      }
      if (relPath === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }

      const safePath = normalize(relPath).replace(/^(\.\.[/\\])+/, '');
      const fullPath = join(distRoot, safePath);

      if (!fullPath.startsWith(distRoot) || !existsSync(fullPath) || !statSync(fullPath).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }

      const ext = extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(readFileSync(fullPath));
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind ephemeral HTTP port'));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise<void>((resClose) => {
            server.close(() => resClose());
          }),
      });
    });
  });
}

function findCompiledWorkletAsset(distDir: string): string | null {
  const assetsDir = join(distDir, 'assets');
  if (!existsSync(assetsDir)) return null;
  const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  for (const f of jsFiles) {
    const content = readFileSync(join(assetsDir, f), 'utf-8');
    if (
      content.includes('wdf-phase90-processor') &&
      content.includes('registerProcessor') &&
      !content.includes('createRoot')
    ) {
      return `assets/${f}`;
    }
  }
  return null;
}

async function main() {
  const requireBrowser = process.argv.includes('--require-browser');
  const distDir = join(process.cwd(), 'dist');
  const outPath = 'reports/m3-browser-audioworklet-live.json';
  mkdirSync(dirname(outPath), { recursive: true });

  const workletAsset = findCompiledWorkletAsset(distDir);
  if (!existsSync(distDir) || !workletAsset) {
    const errReport = {
      schemaVersion: '3.0.0',
      generatedAt: new Date().toISOString(),
      status: 'fail',
      error: 'dist/ or compiled Phase90AudioWorkletProcessor bundle missing. Run `npm run build` first.',
    };
    writeFileSync(outPath, JSON.stringify(errReport, null, 2) + '\n', 'utf-8');
    console.error(errReport.error);
    process.exitCode = 1;
    return;
  }

  interface PlaywrightBrowser {
    newPage: () => Promise<any>;
    close: () => Promise<void>;
    version: () => string;
  }
  interface PlaywrightModule {
    chromium: {
      launch: (opts: Record<string, unknown>) => Promise<PlaywrightBrowser>;
    };
  }

  const extractPlaywright = (mod: any): PlaywrightModule | null => {
    if (mod && mod.chromium) return mod as PlaywrightModule;
    if (mod && mod.default && mod.default.chromium) return mod.default as PlaywrightModule;
    return null;
  };

  const loadPlaywright = async (): Promise<PlaywrightModule | null> => {
    const loadErrors: string[] = [];
    const installDir = process.env.PLAYWRIGHT_INSTALL_DIR?.trim();
    const customPath = process.env.PLAYWRIGHT_MODULE_PATH?.trim();

    // 1. Resolve from isolated install directory's package.json (cleanest for /tmp/pw-runner)
    if (installDir && existsSync(join(installDir, 'package.json'))) {
      try {
        const req = createRequire(join(installDir, 'package.json'));
        const pw = extractPlaywright(req('playwright'));
        if (pw) return pw;
      } catch (err: any) {
        loadErrors.push(`createRequire(${installDir}/package.json): ${err?.message || err}`);
      }
    }

    // 2. Direct path via PLAYWRIGHT_MODULE_PATH (CJS then ESM)
    if (customPath && existsSync(customPath)) {
      const basePkg = join(dirname(dirname(customPath)), 'package.json');
      try {
        const req = createRequire(existsSync(basePkg) ? basePkg : join(process.cwd(), 'package.json'));
        const pw = extractPlaywright(req(customPath));
        if (pw) return pw;
      } catch (err: any) {
        loadErrors.push(`createRequire(${customPath}): ${err?.message || err}`);
      }
      try {
        const entry = statSync(customPath).isDirectory()
          ? join(customPath, 'index.mjs')
          : customPath;
        if (existsSync(entry)) {
          const pw = extractPlaywright(await import(pathToFileURL(entry).href));
          if (pw) return pw;
        }
      } catch (err: any) {
        loadErrors.push(`import(${customPath}): ${err?.message || err}`);
      }
    }

    // 3. Standard local resolution
    try {
      const moduleName = 'playwright';
      const pw = extractPlaywright(await import(moduleName));
      if (pw) return pw;
    } catch (err: any) {
      loadErrors.push(`import('playwright'): ${err?.message || err}`);
    }

    if (requireBrowser && loadErrors.length > 0) {
      console.error('Playwright load diagnostics:\n  ' + loadErrors.join('\n  '));
    }
    return null;
  };

  const playwright = await loadPlaywright();

  if (!playwright) {
    const pendingReport = {
      schemaVersion: '3.0.0',
      generatedAt: new Date().toISOString(),
      status: requireBrowser ? 'fail' : 'pending_playwright_or_browser',
      workletAsset,
      note: 'Playwright is not installed in this environment. Install playwright + Chromium (e.g. GitHub Actions browser-audioworklet job) to run live Chromium AudioWorklet audio-thread verification.',
    };
    writeFileSync(outPath, JSON.stringify(pendingReport, null, 2) + '\n', 'utf-8');
    console.log('=== M3.11 Live Browser AudioWorklet Verification ===');
    console.log('Status:', pendingReport.status);
    console.log(`Saved report to ${outPath}`);
    if (requireBrowser) {
      process.exitCode = 1;
    }
    return;
  }

  const server = await startDistServer(distDir);
  let browser: PlaywrightBrowser | null = null;

  try {
    browser = await playwright.chromium.launch({
      headless: true,
      args: [
        '--autoplay-policy=no-user-gesture-required',
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--mute-audio',
        '--disable-gpu',
        '--no-sandbox',
      ],
    });
    const browserVersion = browser.version();

    // 1. Verify production app loads cleanly at BOTH `/` and `/wdf-phase90/` (GitHub Pages subpath)
    const subpathChecks: Array<{
      path: string;
      status: 'pass' | 'fail';
      pageErrors: string[];
      failedRequests: string[];
    }> = [];

    for (const mountPath of ['/', '/wdf-phase90/']) {
      const page = await browser.newPage();
      const pageErrors: string[] = [];
      const failedRequests: string[] = [];
      page.on('pageerror', (err: Error) => pageErrors.push(err.message));
      page.on('response', (resp: { status: () => number; url: () => string }) => {
        if (resp.status() >= 400) {
          failedRequests.push(`${resp.status()} ${resp.url()}`);
        }
      });

      await page.goto(`${server.url}${mountPath}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(300);

      subpathChecks.push({
        path: mountPath,
        status: pageErrors.length === 0 && failedRequests.length === 0 ? 'pass' : 'fail',
        pageErrors,
        failedRequests,
      });

      await page.close();
    }

    // 2. Execute live AudioWorklet audio-thread & OfflineAudioContext verification inside Chromium
    const page = await browser.newPage();
    const audioPageErrors: string[] = [];
    page.on('pageerror', (err: Error) => audioPageErrors.push(err.message));
    await page.addInitScript('window.__name = window.__name || function(t) { return t; };');
    await page.goto(`${server.url}/wdf-phase90/`, { waitUntil: 'networkidle' });

    // Use a plain JS script string so tsx/esbuild keepNames (__name) transforms never leak into browser evaluate()
    const evalScript = `(async function(relativeWorkletPath) {
      const errors = [];
      const workletUrl = new URL('./' + relativeWorkletPath, window.location.href).href;

      // --- A) OfflineAudioContext AudioWorklet verification (48 kHz, 0.25 s = 12,000 samples) ---
      const offlineSampleRate = 48000;
      const offlineFrames = 12000;
      const offlineCtx = new OfflineAudioContext(2, offlineFrames, offlineSampleRate);
      await offlineCtx.audioWorklet.addModule(workletUrl);

      const oscOff = offlineCtx.createOscillator();
      oscOff.type = 'sine';
      oscOff.frequency.value = 1000;
      const ampOff = offlineCtx.createGain();
      ampOff.gain.value = 0.5;
      const workletOff = new AudioWorkletNode(offlineCtx, 'wdf-phase90-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: {
          bypassEnabled: false,
          diagnosticsEnabled: false,
          scopeEnabled: false,
        },
      });
      oscOff.connect(ampOff);
      ampOff.connect(workletOff);
      workletOff.connect(offlineCtx.destination);
      oscOff.start(0);

      const rendered = await offlineCtx.startRendering();
      const ch0 = rendered.getChannelData(0);
      let offPeak = 0;
      let offSumSq = 0;
      let offNonFinite = 0;
      for (let i = 0; i < ch0.length; i++) {
        const v = ch0[i];
        if (!Number.isFinite(v)) {
          offNonFinite++;
        } else {
          const a = Math.abs(v);
          if (a > offPeak) offPeak = a;
          offSumSq += v * v;
        }
      }
      const offRms = Math.sqrt(offSumSq / Math.max(1, ch0.length));
      const offlineCheck = {
        sampleRate: offlineSampleRate,
        renderedFrames: ch0.length,
        peakAbs: Number(offPeak.toFixed(6)),
        rms: Number(offRms.toFixed(6)),
        nonFiniteCount: offNonFinite,
        passed: offNonFinite === 0 && offPeak > 0.01 && offPeak < 10.0,
      };

      // --- B) Live AudioContext real-time AudioWorklet audio-thread verification (~1.4 s) ---
      const ctx = new AudioContext({ sampleRate: 48000 });
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      await ctx.audioWorklet.addModule(workletUrl);

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 220;
      const gain = ctx.createGain();
      gain.gain.value = 0.25;
      const muteOut = ctx.createGain();
      muteOut.gain.value = 1e-6;

      const node = new AudioWorkletNode(ctx, 'wdf-phase90-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: {
          bypassEnabled: false,
          bypassMode: 'stateful',
          channelPolicy: 'stereo_downmix_avg',
          inputCalibration: 'unity_1v_fs',
          telemetryRateHz: 20,
          diagnosticsEnabled: true,
          scopeEnabled: true,
        },
      });

      let latestSnapshot = null;
      let telemetryEventsReceived = 0;
      let scopeEventsReceived = 0;
      let bypassTransitionObserved = false;
      let presetSwitchObserved = false;

      node.port.onmessage = function(ev) {
        const msg = ev.data;
        if (!msg) return;
        if (msg.type === 'telemetry') {
          telemetryEventsReceived++;
          latestSnapshot = msg.snapshot;
          if (msg.snapshot.isBypassed) bypassTransitionObserved = true;
          if (msg.snapshot.profile === 'vintage_musical') presetSwitchObserved = true;
        } else if (msg.type === 'scope') {
          scopeEventsReceived++;
        } else if (msg.type === 'processorError') {
          errors.push('processorError(' + msg.code + '): ' + msg.message);
        }
      };

      osc.connect(gain);
      gain.connect(node);
      node.connect(muteOut);
      muteOut.connect(ctx.destination);
      osc.start();

      function sleep(ms) {
        return new Promise(function(resolve) { setTimeout(resolve, ms); });
      }
      await sleep(350);
      node.port.postMessage({ type: 'setParam', id: 0, value: 3.5 });
      await sleep(250);
      node.port.postMessage({
        type: 'applyPresetAtomic',
        payload: {
          config: {
            profile: 'vintage_musical',
            jfetModel: 'smooth_musical',
            lfoShape: 'curved_analog',
            speedHz: 2.2,
            feedbackEnabled: true,
            feedbackAmount: 0.45,
          },
          preserveLfoPhase: true,
        },
      });
      await sleep(300);
      node.port.postMessage({ type: 'setBypass', bypassed: true, mode: 'stateful' });
      await sleep(250);
      node.port.postMessage({ type: 'setBypass', bypassed: false, mode: 'stateful' });
      await sleep(250);
      node.port.postMessage({ type: 'requestSnapshot' });
      await sleep(80);

      osc.stop();
      await ctx.close();

      const snap = latestSnapshot || {};
      const timing = snap.timing || {};
      const liveMetrics = {
        sampleRate: snap.sampleRate || ctx.sampleRate,
        framesProcessed: snap.framesProcessed || 0,
        quantaMeasured: timing.quantaMeasured || 0,
        quantumBudgetMs: timing.quantumBudgetMs || (128 / 48000) * 1000,
        avgMs: timing.avgMs || 0,
        medianMs: timing.medianMs || 0,
        p95Ms: timing.p95Ms || 0,
        p99Ms: timing.p99Ms || 0,
        maxMs: timing.maxMs || 0,
        budgetUtilizationPct: timing.budgetUtilizationPct || 0,
        quantaOverBudget: timing.quantaOverBudget || 0,
        timingAvailable: Boolean(timing.timingAvailable),
        nonFiniteInputCount: snap.nonFiniteInputCount || 0,
        nonFiniteOutputCount: snap.nonFiniteOutputCount || 0,
        processorErrorCount: snap.processorErrorCount || 0,
        outputPeakAbs: snap.outputPeakAbs || 0,
        outputRms: snap.outputRms || 0,
        telemetryEventsReceived: telemetryEventsReceived,
        scopeEventsReceived: scopeEventsReceived,
        bypassTransitionObserved: bypassTransitionObserved,
        presetSwitchObserved: presetSwitchObserved,
      };

      return { offlineCheck: offlineCheck, liveMetrics: liveMetrics, errors: errors };
    })(${JSON.stringify(workletAsset)})`;

    const browserResult: {
      offlineCheck: OfflineWorkletCheck;
      liveMetrics: LiveWorkletMetrics;
      errors: string[];
    } = await page.evaluate(evalScript);

    await page.close();

    const allSubpathsPass = subpathChecks.every((s) => s.status === 'pass');
    const livePassed =
      browserResult.offlineCheck.passed &&
      browserResult.liveMetrics.framesProcessed > 0 &&
      browserResult.liveMetrics.telemetryEventsReceived > 0 &&
      browserResult.liveMetrics.nonFiniteOutputCount === 0 &&
      browserResult.liveMetrics.processorErrorCount === 0 &&
      browserResult.liveMetrics.bypassTransitionObserved &&
      browserResult.liveMetrics.presetSwitchObserved &&
      browserResult.errors.length === 0 &&
      audioPageErrors.length === 0;

    const report = {
      schemaVersion: '3.0.0',
      generatedAt: new Date().toISOString(),
      status: allSubpathsPass && livePassed ? 'pass' : 'fail',
      browser: {
        engine: 'chromium',
        version: browserVersion,
      },
      workletAsset,
      subpathChecks,
      offlineWorkletCheck: browserResult.offlineCheck,
      liveAudioThreadMetrics: browserResult.liveMetrics,
      errors: [...audioPageErrors, ...browserResult.errors],
    };

    writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');
    console.log('=== M3.11 Live Browser AudioWorklet Verification ===');
    console.log(`Browser: Chromium ${browserVersion}`);
    console.log(`Status : ${report.status}`);
    console.log(
      `Offline: frames=${browserResult.offlineCheck.renderedFrames}, peak=${browserResult.offlineCheck.peakAbs}, rms=${browserResult.offlineCheck.rms}`
    );
    console.log(
      `Live   : frames=${browserResult.liveMetrics.framesProcessed}, telemetry=${browserResult.liveMetrics.telemetryEventsReceived}, avgMs=${browserResult.liveMetrics.avgMs.toFixed(4)} (${browserResult.liveMetrics.budgetUtilizationPct.toFixed(2)}% budget), overBudget=${browserResult.liveMetrics.quantaOverBudget}`
    );
    console.log(`Saved report to ${outPath}`);

    if (report.status !== 'pass') {
      console.error('Failure diagnostics:', JSON.stringify({
        subpathChecks,
        offlineWorkletCheck: browserResult.offlineCheck,
        liveAudioThreadMetrics: browserResult.liveMetrics,
        errors: report.errors,
      }, null, 2));
      process.exitCode = 1;
    }
  } finally {
    if (browser) {
      await browser.close();
    }
    await server.close();
  }
}

main().catch((err) => {
  console.error('Live browser AudioWorklet test failed:', err);
  process.exitCode = 1;
});
