/**
 * M2.2 Reference Dataset Inspector (`npm run references:inspect`)
 *
 * Inspects references/manifest.json, checks local availability, computes SHA-256
 * hashes, parses WAV headers (sample rate, bit depth, channels, duration), probes
 * local external toolchain availability (ngspice, faust, bun, g++), and writes
 * reports/m2-reference-manifest.json.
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
  };

  const summary: Record<ReferenceAvailabilityStatus, number> = {
    available_in_repo: 0,
    available_local_cache: 0,
    not_fetched: 0,
    unavailable_tool: 0,
    unavailable_no_public_dataset: 0,
  };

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
          notes.push(`WAV decode warning: ${err instanceof Error ? err.message : String(err)}`);
        }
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
    schemaVersion: '2.0.0',
    generatedAt: new Date().toISOString(),
    schemaErrors,
    toolchains,
    summary,
    entries: inspected,
  };

  const outPath = 'reports/m2-reference-manifest.json';
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');

  return { schemaErrors, toolchains, entries: inspected, summary };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const res = inspectReferences();
  console.log('=== M2 Reference Dataset Inspection ===');
  console.log(
    `Toolchains: node=${res.toolchains.node.available} | bun=${res.toolchains.bun.available} | g++=${res.toolchains.gpp.available} | ngspice=${res.toolchains.ngspice.available} | faust=${res.toolchains.faust.available}`
  );
  console.log('Availability summary:', res.summary);
  for (const e of res.entries) {
    const audioStr = e.detectedAudio
      ? ` [${e.detectedAudio.format} ${e.detectedAudio.sampleRate}Hz ${e.detectedAudio.channels}ch ${e.detectedAudio.durationSec}s | ${e.detectedAudio.normalization}]`
      : '';
    console.log(`- [${e.status}] (Cat ${e.category}) ${e.id}${audioStr}`);
  }
  console.log('Saved report to reports/m2-reference-manifest.json');
}
