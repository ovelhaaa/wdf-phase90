/**
 * M4.2 Local Offline CLAP Plugin Build, Conformance & Parity Runner (`npm run validate:plugin`)
 *
 * Compiles `native/plugin/wdf_phase90_clap.cpp` into a real shared `.clap` binary
 * (`-std=c++17 -O3 -shared -fPIC -fno-exceptions -fno-rtti -Wall -Wextra -Werror`),
 * compiles and executes the C++ CLAP host conformance harness (`wdf_phase90_clap_host_test`),
 * and writes `reports/m4-plugin-validation.json`.
 */

import { execSync } from 'node:child_process';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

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
  const outReportPath = 'reports/m4-plugin-validation.json';
  mkdirSync(dirname(outReportPath), { recursive: true });
  mkdirSync('references/cache', { recursive: true });

  const gpp = whichBinary('g++');
  if (!gpp) {
    const report = {
      schemaVersion: '4.2.0',
      generatedAt: new Date().toISOString(),
      status: 'unavailable',
      note: 'g++ compiler not found in PATH.',
    };
    writeFileSync(outReportPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');
    console.log('g++ unavailable; skipped native CLAP plugin validation.');
    return;
  }

  const compilerVersion = execSync('g++ --version', { stdio: ['ignore', 'pipe', 'ignore'] })
    .toString()
    .split(/\r?\n/)[0]
    .trim();

  const clapSoPath = 'references/cache/wdf_phase90.clap';
  const hostBinPath = 'references/cache/wdf_phase90_clap_host_test';

  // 1. Build real shared CLAP plugin (+ custom GUI backend) with strict warnings & -fno-exceptions -fno-rtti
  execSync(
    `g++ -std=c++17 -O3 -shared -fPIC -fvisibility=hidden -fno-exceptions -fno-rtti -Wall -Wextra -Werror ` +
      `-Inative/plugin/offline_clap_compat -Inative/cpp -Inative/plugin ` +
      `native/plugin/wdf_phase90_clap.cpp native/plugin/gui/wdf_phase90_gui_platform.cpp -o ${clapSoPath} -lm`,
    { stdio: 'inherit' }
  );

  // Exercise the actual GUI producer and CLAP consumer under backpressure.
  execSync(
    'g++ -std=c++17 -O2 -Wall -Wextra -Werror -Inative/plugin/offline_clap_compat ' +
      '-Inative/cpp -Inative/plugin native/plugin/gui_queue_test.cpp ' +
      'native/plugin/gui/wdf_phase90_gui_platform.cpp -o references/cache/gui_queue_test ' +
      '&& references/cache/gui_queue_test',
    { stdio: 'inherit' }
  );

  // 2. Build CLAP host conformance, GUI & parity test runner
  execSync(
    `g++ -std=c++17 -O3 -Wall -Wextra -Werror ` +
      `-Inative/plugin/offline_clap_compat -Inative/cpp -Inative/plugin ` +
      `native/plugin/wdf_phase90_clap_host_test.cpp -o ${hostBinPath} -ldl -lm`,
    { stdio: 'inherit' }
  );

  // 3. Run host conformance + GUI lifecycle/renderer + multi-rate numerical parity + state round-trip + benchmark
  const rawJson = execSync(`./${hostBinPath} ${clapSoPath} --json`, {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
    .toString()
    .trim();
  const parsed = JSON.parse(rawJson);

  const binarySizeBytes = statSync(clapSoPath).size;

  const report = {
    schemaVersion: '4.3.0',
    generatedAt: new Date().toISOString(),
    compiler: compilerVersion,
    buildFlags: '-std=c++17 -O3 -shared -fPIC -fvisibility=hidden -fno-exceptions -fno-rtti -Wall -Wextra -Werror',
    clapBinaryBytes: binarySizeBytes,
    ...parsed,
  };

  writeFileSync(outReportPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');

  console.log('=== M4.3 Native CLAP 1.2 + Custom UI Desktop Plugin Validation ===');
  console.log(`Compiler : ${compilerVersion}`);
  console.log(`Plugin   : ${report.pluginName} (${report.pluginId}) v${report.pluginVersion} [CLAP ${report.clapVersion}]`);
  console.log(`Binary   : ${(binarySizeBytes / 1024).toFixed(1)} KB (${clapSoPath})`);
  console.log(`Status   : ${report.status}`);
  for (const c of report.checks) {
    console.log(`  [${c.passed ? 'PASS' : 'FAIL'}] ${String(c.name).padEnd(42)} | ${c.detail}`);
  }
  const b = report.stereoBenchmark48k;
  console.log(
    `  [BENCH] stereo_48k_f32_128f | avg=${b.avgQuantumMs.toFixed(5)} ms (${b.budgetUtilizationPct.toFixed(3)}% budget) | ${b.realtimeFactor.toFixed(1)}x RT`
  );
  console.log(`Saved report to ${outReportPath}`);

  if (report.status !== 'pass') {
    process.exitCode = 1;
  }
}

main();
