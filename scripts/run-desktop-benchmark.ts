/**
 * M6 Desktop Plugin Performance Benchmark Runner (`npm run benchmark:desktop`)
 *
 * Compiles the Release `.clap` binary and `native/plugin/duna_m6_benchmark.cpp`,
 * executes DSP (single + multi-instance 1/8/16/32) and GUI software renderer benchmarks,
 * and writes `reports/m6-desktop-performance.json`.
 */

import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release } from 'node:os';
import { dirname } from 'node:path';

interface VersionManifest {
  productName: string;
  pluginId: string;
  version: string;
  numericVersion: string;
  clapVersion: string;
}

function whichBinary(name: string): string | null {
  try {
    const out = execSync(`which ${name}`, { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    return out || null;
  } catch {
    return null;
  }
}

function main() {
  const outReportPath = 'reports/m6-desktop-performance.json';
  mkdirSync(dirname(outReportPath), { recursive: true });
  mkdirSync('references/cache', { recursive: true });

  const versionMeta: VersionManifest = JSON.parse(
    readFileSync('native/plugin/VERSION.json', 'utf-8')
  );

  if (!whichBinary('g++')) {
    const report = {
      schemaVersion: '6.0.0',
      generatedAt: new Date().toISOString(),
      status: 'BLOCKED',
      reason: 'g++ compiler not found in PATH.',
    };
    writeFileSync(outReportPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');
    console.error('BLOCKED: g++ not found in PATH.');
    process.exitCode = 1;
    return;
  }

  const compilerVersion = execSync('g++ --version', { stdio: ['ignore', 'pipe', 'ignore'] })
    .toString()
    .split(/\r?\n/)[0]
    .trim();

  const clapPath = 'references/cache/wdf_phase90.clap';
  const benchBin = 'references/cache/duna_m6_benchmark';
  const buildFlags =
    '-std=c++17 -O3 -shared -fPIC -fvisibility=hidden -fno-exceptions -fno-rtti -Wall -Wextra -Werror';

  execSync(
    `g++ ${buildFlags} -Inative/plugin/offline_clap_compat -Inative/cpp -Inative/plugin ` +
      `native/plugin/wdf_phase90_clap.cpp native/plugin/gui/wdf_phase90_gui_platform.cpp -o ${clapPath} -lm`,
    { stdio: 'inherit' }
  );

  execSync(
    `g++ -std=c++17 -O3 -Wall -Wextra -Werror -Inative/plugin/offline_clap_compat -Inative/cpp -Inative/plugin ` +
      `native/plugin/duna_m6_benchmark.cpp -o ${benchBin} -ldl -lm`,
    { stdio: 'inherit' }
  );

  const rawJson = execSync(`./${benchBin} ${clapPath} --json`, {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
    .toString()
    .trim();
  const parsed = JSON.parse(rawJson);

  const report = {
    schemaVersion: '6.0.0',
    generatedAt: new Date().toISOString(),
    status: 'PASS',
    product: versionMeta,
    environment: {
      os: `${platform()} ${release()}`,
      arch: arch(),
      cpuModel: cpus()[0]?.model ?? 'unknown',
      cpuCores: cpus().length,
      compiler: compilerVersion,
      buildFlags,
    },
    ...parsed,
  };

  writeFileSync(outReportPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');

  console.log(`=== M6 Desktop Performance Benchmark (${versionMeta.productName} v${versionMeta.version}) ===`);
  console.log(`CPU      : ${report.environment.cpuModel} (${report.environment.cpuCores} cores)`);
  console.log(`Compiler : ${compilerVersion}`);
  for (const r of report.dspSingleInstance) {
    console.log(
      `  DSP ${String(r.sampleRateHz).padStart(6)} Hz / ${String(r.blockSize).padStart(3)}f | ` +
        `avg=${r.avgMs.toFixed(5)} ms (p95=${r.p95Ms.toFixed(5)} ms, p99=${r.p99Ms.toFixed(5)} ms) | ` +
        `${r.budgetUtilizationPct.toFixed(3)}% budget | ${r.realtimeFactor.toFixed(1)}x RT`
    );
  }
  for (const m of report.dspMultiInstance48k128) {
    console.log(
      `  Multi ${String(m.instances).padStart(2)}x @ 48k/128 | avg=${m.avgMs.toFixed(5)} ms ` +
        `(p95=${m.p95Ms.toFixed(5)} ms) | ${m.budgetUtilizationPct.toFixed(3)}% budget`
    );
  }
  const g = report.guiRenderer;
  console.log(
    `  GUI 960x500 @ 30Hz | cold=${g.coldFirstFrameWithChassisBuild.avgMs.toFixed(2)} ms -> ` +
      `cached=${g.steadyAnimatedFrame30Hz.avgMs.toFixed(2)} ms (${g.plateCacheSpeedup.toFixed(2)}x speedup, ` +
      `${g.steadyAnimatedFrame30Hz.cpuPctAt30Hz.toFixed(2)}% of 33.3ms frame, ${g.editorBufferMemoryMb.toFixed(2)} MB/editor)`
  );
  console.log(`Saved report to ${outReportPath}`);
}

main();
