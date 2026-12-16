/**
 * M2.2 / M3.1 Local External Reference Fetcher (`npm run references:fetch`)
 *
 * Downloads publicly reachable external reference files declared in
 * references/manifest.json into gitignored references/cache/ while
 * respecting external licensing (never commits third-party audio to Git)
 * and verifying pinned SHA-256 checksums immediately upon download or cache hit.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ReferenceManifest } from '../src/validation/referenceDataset';

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

async function fetchFile(url: string, timeoutMs: number = 20000): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const manifestPath = 'references/manifest.json';
  const manifest: ReferenceManifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));

  const force = process.argv.includes('--force');
  const strict = process.argv.includes('--strict');
  let downloaded = 0;
  let skipped = 0;
  let failed = 0;
  let hashMismatch = 0;

  console.log(`=== M3 Reference Fetcher (${manifest.entries.length} manifest entries) ===`);

  for (const entry of manifest.entries) {
    if (!entry.url || !entry.localPath || entry.redistributableInGit) {
      continue;
    }

    if (existsSync(entry.localPath) && !force) {
      const existing = readFileSync(entry.localPath);
      const actualHash = sha256(existing);
      if (entry.sha256Expected && actualHash !== entry.sha256Expected) {
        console.error(
          `[CORRUPT] ${entry.id} -> ${entry.localPath} SHA-256 mismatch! expected=${entry.sha256Expected}, actual=${actualHash}`
        );
        hashMismatch++;
      } else {
        console.log(
          `[CACHED] ${entry.id} -> ${entry.localPath} (${existing.length} bytes, sha256=${actualHash.slice(0, 12)}... OK)`
        );
        skipped++;
      }
      continue;
    }

    try {
      process.stdout.write(`[FETCH ] ${entry.id} <- ${entry.url} ... `);
      const data = await fetchFile(entry.url);
      const hash = sha256(data);
      if (entry.sha256Expected && hash !== entry.sha256Expected) {
        console.log(
          `HASH MISMATCH! expected=${entry.sha256Expected.slice(0, 12)}..., got=${hash.slice(0, 12)}... (REJECTED)`
        );
        hashMismatch++;
        continue;
      }
      mkdirSync(dirname(entry.localPath), { recursive: true });
      writeFileSync(entry.localPath, data);
      console.log(`OK (${data.length} bytes, sha256=${hash.slice(0, 12)}... VERIFIED)`);
      downloaded++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`UNAVAILABLE (${msg})`);
      failed++;
    }
  }

  console.log(
    `Done. Downloaded: ${downloaded}, Verified cached: ${skipped}, Hash mismatches: ${hashMismatch}, Unavailable/failed: ${failed}.`
  );
  console.log('Note: Local files are stored in gitignored references/cache/ and must NOT be committed.');

  if (hashMismatch > 0 || (strict && failed > 0)) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('references:fetch failed:', err);
  process.exitCode = 1;
});
