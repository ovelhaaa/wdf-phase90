/**
 * M3.11 Browser AudioWorklet Bundle & Integration Verification (`npm run test:browser`)
 *
 * Phase 1 (Production Bundle Check — always executed):
 *   Verifies that `dist/` produced by `npm run build` contains:
 *     - A compiled ES JavaScript bundle for `Phase90AudioWorkletProcessor` containing
 *       `registerProcessor` and `'wdf-phase90-processor'` (NOT an uncompiled `.ts` file).
 *     - A compiled ES JavaScript bundle for `referenceLabWorker`.
 *     - Relative asset references compatible with GitHub Pages subpaths.
 *
 * Phase 2 (Real Browser AudioWorklet Execution — only if Chromium/Playwright is installed):
 *   If Chromium/Playwright is absent in the current environment, exits cleanly while
 *   explicitly marking `browserAudioThreadExecution: "pending_browser_binary"` —
 *   NEVER pretending mocked Node tests prove real browser audio-thread execution.
 */

import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

function probeBrowser(): string | null {
  for (const bin of ['chromium', 'chromium-browser', 'google-chrome']) {
    try {
      const p = execSync(`which ${bin}`, { stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .trim();
      if (p) return p;
    } catch {
      // continue
    }
  }
  return null;
}

function verifyViteDistBundles() {
  const distDir = 'dist';
  const assetsDir = join(distDir, 'assets');
  if (!existsSync(distDir) || !existsSync(assetsDir)) {
    return {
      distPresent: false,
      workletBundleFound: false,
      workletBundleFile: null as string | null,
      workerBundleFound: false,
      workerBundleFile: null as string | null,
      relativeBaseHtml: false,
      errors: ['dist/assets/ not found. Run `npm run build` before `npm run test:browser`.'],
    };
  }

  const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf-8');
  const relativeBaseHtml = indexHtml.includes('./assets/') || !indexHtml.includes('"/assets/');

  const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  let workletBundleFile: string | null = null;
  let workerBundleFile: string | null = null;

  for (const f of jsFiles) {
    const content = readFileSync(join(assetsDir, f), 'utf-8');
    if (
      content.includes('wdf-phase90-processor') &&
      content.includes('registerProcessor') &&
      f.toLowerCase().includes('worklet')
    ) {
      workletBundleFile = join('dist/assets', f);
    } else if (
      !workletBundleFile &&
      content.includes('wdf-phase90-processor') &&
      content.includes('registerProcessor') &&
      !content.includes('createRoot')
    ) {
      workletBundleFile = join('dist/assets', f);
    }

    if (
      f.toLowerCase().includes('referencelabworker') &&
      (content.includes('delay_polarity_gain') || content.includes('postMessage'))
    ) {
      workerBundleFile = join('dist/assets', f);
    } else if (
      !workerBundleFile &&
      f.toLowerCase().includes('worker') &&
      content.includes('delay_polarity_gain') &&
      !content.includes('createRoot')
    ) {
      workerBundleFile = join('dist/assets', f);
    }
  }

  const errors: string[] = [];
  if (!workletBundleFile) {
    errors.push('No compiled standalone AudioWorklet JS bundle containing registerProcessor("wdf-phase90-processor") found in dist/assets/.');
  }
  if (!workerBundleFile) {
    errors.push('No compiled Reference Lab Web Worker JS bundle found in dist/assets/.');
  }
  if (!relativeBaseHtml) {
    errors.push('dist/index.html uses root-absolute /assets/ URLs instead of GitHub-Pages-safe relative ./assets/ URLs.');
  }

  return {
    distPresent: true,
    workletBundleFound: Boolean(workletBundleFile),
    workletBundleFile,
    workerBundleFound: Boolean(workerBundleFile),
    workerBundleFile,
    relativeBaseHtml,
    errors,
  };
}

function main() {
  const bundleCheck = verifyViteDistBundles();
  const browserBinary = probeBrowser();

  const report = {
    schemaVersion: '3.0.0',
    generatedAt: new Date().toISOString(),
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    bundleVerification: {
      status: bundleCheck.errors.length === 0 ? 'pass' : 'fail',
      ...bundleCheck,
    },
    browserAudioThreadExecution: {
      status: browserBinary ? 'browser_detected_playwright_optional' : 'pending_browser_binary',
      browserBinary,
      note: browserBinary
        ? 'Browser binary detected; install Playwright to execute full automated live AudioWorklet audio-thread smoke test.'
        : 'No Chromium/Chrome binary is installed in this Linux container. Real browser AudioWorklet audio-thread execution has NOT been executed here and is explicitly marked pending (not mocked as passed).',
    },
  };

  const outPath = 'reports/m3-browser-audioworklet-check.json';
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');

  console.log('=== M3.11 AudioWorklet Bundle & Browser Verification ===');
  console.log('Bundle verification:', report.bundleVerification.status);
  console.log('  Worklet bundle:', bundleCheck.workletBundleFile ?? 'MISSING');
  console.log('  RefLab Worker :', bundleCheck.workerBundleFile ?? 'MISSING');
  console.log('  Relative base :', bundleCheck.relativeBaseHtml);
  console.log('Browser audio-thread status:', report.browserAudioThreadExecution.status);
  console.log(`Saved report to ${outPath}`);

  if (bundleCheck.errors.length > 0) {
    console.error('Bundle errors:', bundleCheck.errors);
    process.exitCode = 1;
  }
}

main();
