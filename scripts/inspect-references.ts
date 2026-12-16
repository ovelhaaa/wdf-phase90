/**
 * M2.2 / M3.1 Reference Dataset Inspector (`npm run references:inspect`)
 *
 * Inspects references/manifest.json, checks local availability, computes SHA-256
 * hashes, enforces pinned integrity checks (SHA-256, sample rate, channels, bit
 * depth, duration, paired dry input identity), probes local external toolchains
 * (node, bun, g++, ngspice, faust, chromium), and writes reports/m2-reference-manifest.json.
 */

import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  InspectedReferenceEntry,
  ReferenceAudioMetadata,
  ReferenceAvailabilityStatus,
  ReferenceManifest,
  validateManifestSchema,
} from '../src/validation/referenceDataset';
import {
  ReferenceIntegrityResult,
  verifyReferenceEntryIntegrity,
} from '../src/validation/regressionThresholds';
import { decodeWavBuffer } from '../src/validation/wavCodec';
import { computeSignalStats } from '../src/validation/waveformMetrics';

function probeTool(cmd: string): { available: boolean; path: string | null } {
  try {
    const out = execSync(`which ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    return { available: out.length > 0, path: out || null };
  } catch {
    return { available: false, path: null };
  }
}

export function inspectReferences(): {
  schemaErrors: string[];
  integrityFailures: ReferenceIntegrityResult[];
  toolchains: Record<string, { available: boolean; path: string | null }>;
  entries: InspectedReferenceEntry[];
  summary: Record<ReferenceAvailabilityStatus, number>;
} {
  const manifest: ReferenceManifest = JSON.parse(
    readFileSync('references/manifest.json', 'utf-8')
  );
  const schemaErrors = validateManifestSchema(manifest);

  const toolchains = {
    node: probeTool('node'),
    bun: probeTool('bun'),
    gpp: probeTool('g++'),
    ngspice: probeTool('ngspice'),
    faust: probeTool('faust'),
    chromium: probeTool('chromium').available
      ? probeTool('chromium')
      : probeTool('chromium-browser').available
      ? probeTool('chromium-browser')
      : probeTool('google-chrome'),
  };

  const summary: Record<ReferenceAvailabilityStatus, number> = {
    available_in_repo: 0,
    available_local_cache: 0,
    not_fetched: 0,
    unavailable_tool: 0,
    unavailable_no_public_dataset: 0,
  };

  const integrityFailures: ReferenceIntegrityResult[] = [];

  const inspected: InspectedReferenceEntry[] = manifest.entries.map((entry) => {
    const notes: string[] = [];
    let fileExists = false;
    let fileSizeBytes: number | null = null;
    let sha256Actual: string | null = null;
    let sha256Match: boolean | null = null;
    let detectedAudio: ReferenceAudioMetadata | null = null;
    let status: ReferenceAvailabilityStatus;

    if (entry.role === 'hardware_placeholder') {
      status = 'unavailable_no_public_dataset';
      notes.push('No verified calibrated 1974 MXR Phase 90 hardware dataset imported.');
    } else if (entry.localPath && existsSync(entry.localPath)) {
      fileExists = true;
      const buf = readFileSync(entry.localPath);
      fileSizeBytes = statSync(entry.localPath).size;
      sha256Actual = createHash('sha256').update(buf).digest('hex');
      if (entry.sha256Expected) {
        sha256Match = sha256Actual === entry.sha256Expected;
      }

      status = entry.redistributableInGit ? 'available_in_repo' : 'available_local_cache';

      if (entry.role === 'spice_netlist' && !toolchains.ngspice.available) {
        notes.push('Netlist exists in repo, but ngspice binary is NOT installed in this environment.');
      }
      if (entry.role === 'faust_dsp' && !toolchains.faust.available) {
        notes.push('Faust harness exists in repo, but faust compiler CLI is NOT installed in this environment.');
      }

      if (entry.localPath.endsWith('.wav')) {
        try {
          const wav = decodeWavBuffer(buf);
          const stats = computeSignalStats(wav.mono);
          detectedAudio = {
            format: wav.formatLabel,
            sampleRate: wav.sampleRate,
            channels: wav.numChannels,
            bitsPerSample: wav.bitsPerSample,
            durationSec: Number(wav.durationSec.toFixed(4)),
            normalization: `peak=${stats.peakAbs.toFixed(4)} FS, rms=${stats.rms.toFixed(4)} FS, dc=${stats.dcOffset.toExponential(2)}`,
          };
        } catch (err) {
          notes.push(`WAV decode error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      const integrity = verifyReferenceEntryIntegrity(
        entry,
        sha256Actual,
        detectedAudio,
        manifest.entries
      );
      if (!integrity.valid) {
        integrityFailures.push(integrity);
        notes.push(...integrity.errors.map((e) => `INTEGRITY FAILURE: ${e}`));
      } else {
        notes.push('SHA-256 and manifest metadata verified.');
      }
    } else {
      status = 'not_fetched';
      notes.push('Run `npm run references:fetch` with network access to cache locally.');
    }

    summary[status]++;

    return {
      ...entry,
      status,
      fileExists,
      fileSizeBytes,
      sha256Actual,
      sha256Match,
      detectedAudio,
      inspectionNotes: notes,
    };
  });

  const report = {
    schemaVersion: '3.0.0',
    generatedAt: new Date().toISOString(),
    schemaErrors,
    integrityFailures,
    toolchains,
    summary,
    entries: inspected,
  };

  const outPath = 'reports/m2-reference-manifest.json';
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');

  return { schemaErrors, integrityFailures, toolchains, entries: inspected, summary };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const strict = process.argv.includes('--strict');
  const res = inspectReferences();
  console.log('=== M3 Reference Dataset Inspection ===');
  console.log(
    `Toolchains: node=${res.toolchains.node.available} | bun=${res.toolchains.bun.available} | g++=${res.toolchains.gpp.available} | ngspice=${res.toolchains.ngspice.available} | faust=${res.toolchains.faust.available} | chromium=${res.toolchains.chromium.available}`
  );
  console.log('Availability summary:', res.summary);
  for (const e of res.entries) {
    const hashFlag =
      e.sha256Match === true ? 'SHA256:OK' : e.sha256Match === false ? 'SHA256:MISMATCH' : 'SHA256:N/A';
    const audioStr = e.detectedAudio
      ? ` [${e.detectedAudio.format} ${e.detectedAudio.sampleRate}Hz ${e.detectedAudio.channels}ch ${e.detectedAudio.durationSec}s]`
      : '';
    console.log(`- [${e.status}] (${hashFlag}, Cat ${e.category}) ${e.id}${audioStr}`);
  }
  if (res.integrityFailures.length > 0) {
    console.error(`INTEGRITY FAILURES (${res.integrityFailures.length}):`);
    for (const f of res.integrityFailures) {
      console.error(`  - ${f.id}: ${f.errors.join('; ')}`);
    }
    process.exitCode = 1;
  }
  if (strict && (res.summary.not_fetched > 0 || res.schemaErrors.length > 0)) {
    console.error(
      `Strict mode failed: not_fetched=${res.summary.not_fetched}, schemaErrors=${res.schemaErrors.length}`
    );
    process.exitCode = 1;
  }
  console.log('Saved report to reports/m2-reference-manifest.json');
}
