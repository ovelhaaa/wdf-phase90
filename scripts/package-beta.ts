/**
 * M6 Private Beta Packaging Script (`npm run package:beta`)
 *
 * Stages a clean, self-contained private beta archive:
 *   dist-beta/Duna-Stereo-Phaser-0.6.0-beta.1-<Platform>.zip
 *
 * Includes ONLY end-user distributable binaries, install/quick-start/known-issues/PT-BR test guide,
 * third-party notices, BUILD_INFO.json, and SHA256SUMS.txt (zero build trees or debug artifacts).
 */

import { execSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { arch as osArch, platform as osPlatform } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';

interface VersionManifest {
  productName: string;
  pluginId: string;
  version: string;
  numericVersion: string;
  clapVersion: string;
  vendor: string;
  url: string;
}

function getArg(name: string): string | null {
  const idx = process.argv.indexOf(name);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return null;
}

function resolveGitCommit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 12);
  try {
    const out = execSync('git rev-parse --short=12 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    return out || 'unknown';
  } catch {
    return 'unknown';
  }
}

function defaultPlatformLabel(): string {
  const p = osPlatform();
  const a = osArch();
  if (p === 'win32') return 'Windows-x64';
  if (p === 'darwin') return a === 'arm64' ? 'macOS-arm64' : 'macOS-x64';
  return a === 'arm64' ? 'Linux-arm64' : 'Linux-x64';
}

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out.sort();
}

function sha256File(filePath: string): string {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

function makeInstallTxt(meta: VersionManifest, platformLabel: string, hasVst3: boolean): string {
  const isWin = platformLabel.startsWith('Windows');
  const isMac = platformLabel.startsWith('macOS');
  const clapPath = isWin
    ? 'C:\\Program Files\\Common Files\\CLAP\\'
    : isMac
      ? '~/Library/Audio/Plug-Ins/CLAP/  (or /Library/Audio/Plug-Ins/CLAP/)'
      : '~/.clap/  (or /usr/lib/clap/)';
  const vst3Path = isWin
    ? 'C:\\Program Files\\Common Files\\VST3\\'
    : isMac
      ? '~/Library/Audio/Plug-Ins/VST3/  (or /Library/Audio/Plug-Ins/VST3/)'
      : '~/.vst3/  (or /usr/lib/vst3/)';

  const securityNote = isWin
    ? `WINDOWS SIGNING NOTICE:\n` +
      `This private beta binary is NOT yet Authenticode code-signed. Windows Defender SmartScreen\n` +
      `or some DAWs may flag an unknown publisher. Do NOT disable antivirus or global Windows\n` +
      `security settings; inspect SHA256SUMS.txt to verify the archive matches what was sent to you.\n`
    : isMac
      ? `MACOS SIGNING & NOTARIZATION NOTICE:\n` +
        `This private beta bundle is NOT yet signed or notarized with an Apple Developer ID.\n` +
        `macOS Gatekeeper may block unsigned bundles on first load. Do NOT disable System Integrity\n` +
        `Protection (SIP) or global Gatekeeper security. Verify SHA256SUMS.txt first; if you trust\n` +
        `this private beta build, review it in System Settings -> Privacy & Security when prompted.\n`
      : `LINUX BINARY NOTICE:\n` +
        `Built as a native ELF shared object linked against standard system libraries (libX11, libm).\n` +
        `Verify integrity against SHA256SUMS.txt before copying into your plugin directory.\n`;

  return (
    `${meta.productName} — Private Beta ${meta.version} (${platformLabel})\n` +
    `Plugin ID: ${meta.pluginId}\n` +
    `======================================================================\n\n` +
    `1. INCLUDED FORMATS\n` +
    `   - CLAP: CLAP/${meta.productName}.clap  (Recommended in REAPER, Bitwig Studio, FL Studio, Studio One)\n` +
    (hasVst3
      ? `   - VST3: VST3/${meta.productName}.vst3  (Use in Ableton Live, Cubase, Nuendo, or any VST3 DAW)\n\n`
      : `   - VST3: Not included in this local offline build (included in CI release-candidate artifacts)\n\n`) +
    `2. WHERE TO COPY THE PLUGIN\n` +
    `   - Copy the CLAP plugin into:\n` +
    `       ${clapPath}\n` +
    (hasVst3
      ? `   - Copy the .vst3 file or complete bundle into:\n` + `       ${vst3Path}\n\n`
      : `\n`) +
    `3. RESCAN & VERIFY VERSION\n` +
    `   - Restart your DAW (or trigger a plugin rescan in Preferences -> Plug-ins).\n` +
    `   - Load "${meta.productName}" on a stereo audio track (or mono-to-stereo guitar/synth bus).\n` +
    `   - Confirm your DAW plugin manager shows version "${meta.version}" (numeric ${meta.numericVersion}).\n\n` +
    `4. ${securityNote}\n` +
    `5. HOW TO UNINSTALL\n` +
    `   - Close your DAW and delete "${meta.productName}.clap"` +
    (hasVst3 ? ` and "${meta.productName}.vst3"` : '') +
    ` from the folders above.\n` +
    `   - This plugin writes zero registry keys, zero background services, and zero telemetry files.\n`
  );
}

function makeQuickStartMd(meta: VersionManifest): string {
  return `# ${meta.productName} — Quick Start (${meta.version})

${meta.productName} is a real-time Wave Digital Filter (WDF) emulation of the classic 1970s 4-stage JFET phaser circuit, extended for stereo DAW workflows.

## Controls Overview
- **SPEED (Hero Knob):** Sets LFO rate (\`0.05 Hz\` to \`20.0 Hz\`). Hold **Shift** while dragging for fine control; **double-click** any knob to reset to default; use the **mouse wheel** for stepped nudges.
- **Factory Presets (\`<\` / \`>\`):** 10 curated starting points, including \`Reference Calibration\` (canonical DAFx-24 scientific model) and musical presets (\`Script Slow\`, \`Script Classic\`, \`Block Resonance\`, \`Subtle Synth\`, etc.).
- **PROFILE (\`PAPER\` / \`VINTAGE\`):** Switches between the pure reference circuit and vintage musical voicing (curved analog LFO, smooth JFET curve, subtle 3% quad mismatch, analog warmth).
- **STAGES / FEEDBACK / SPREAD / BIAS / DEPTH / DUTY:** Circuit-level sculpting controls.
- **STEREO (\`0°–180°\`):** Offsets the right-channel LFO phase for wide stereo phaser movement.
- **MIX (\`0%–100%\`):** Blends dry and phased signals smoothly.
- **BYPASS (Orange Key):** Click-free 5 ms crossfade bypass while keeping the LFO running in phase.

## Tips for First Session
1. Try **Script Classic** on clean electric guitar or Rhodes piano, then bring **Stereo Phase** up to \`90°\`.
2. Switch to **Block Resonance** on synth pads or bass for deeper resonant sweeps.
3. Automate **Speed**, **Mix**, and **Bypass** from your DAW and listen for smooth transitions.
`;
}

function makeKnownIssuesMd(meta: VersionManifest, platformLabel: string, hasVst3: boolean): string {
  return `# Known Issues & Private Beta Limitations — ${meta.productName} ${meta.version}

Package target: \`${platformLabel}\`

## Important Beta Scope Notes
1. **Unsigned / Unnotarized Binaries:** This private beta is not yet code-signed (Windows Authenticode) or Apple Developer ID notarized (macOS).
2. **Fixed Window Canvas (960×500 logical px):** The hardware-inspired editor window uses a fixed aspect ratio and does not yet support free user drag-resizing. High-DPI coordinate scaling is mapped automatically on Windows and macOS; please report any blurry scaling or offset mouse clicks along with your monitor DPI/scale setting.
3. **Host Matrix Still In Manual Testing:** Automated CLAP conformance, stress, and sanitizer checks pass, and CI runs independent \`clap-validator\` / \`pluginval\` checks, but real-world DAW testing (REAPER, Ableton Live, FL Studio, Bitwig, Cubase, Studio One) is actively being collected during this private beta.
4. **Intentionally Deferred Features (Planned for Future Milestones):**
   - DAW Tempo Sync (musical note subdivisions)
   - User Preset Save/Load Browser & A/B Compare
   - Installer packages (\`.msi\` / \`.pkg\`) & Audio Unit (AUv2) format
   - Stereo Linked/Unlinked dual-rate modes
${
  !hasVst3
    ? `5. **Local Offline Package Notice:** This archive was packaged from a local offline build without CMake/\`clap-wrapper\`, so only the native CLAP binary is bundled here. Use the GitHub Actions \`desktop-plugin\` artifact for combined CLAP + VST3 packages.\n`
    : ''
}`;
}

function makeThirdPartyNotices(meta: VersionManifest, clapWrapperRef: string): string {
  return (
    `THIRD-PARTY SOFTWARE NOTICES — ${meta.productName} ${meta.version}\n` +
    `======================================================================\n\n` +
    `1. CLAP (CLever Audio Plugin) API Headers (${meta.clapVersion})\n` +
    `   Source: https://github.com/free-audio/clap\n` +
    `   License: MIT License (Copyright (c) 2021 Alexandre BIQUE and contributors)\n\n` +
    `2. clap-wrapper (ref: ${clapWrapperRef})\n` +
    `   Source: https://github.com/free-audio/clap-wrapper\n` +
    `   License: MIT License (Copyright (c) 2022-2025 free-audio contributors)\n\n` +
    `3. {fmt} (when bundled via clap-wrapper VST3 build)\n` +
    `   Source: https://github.com/fmtlib/fmt\n` +
    `   License: MIT License\n\n` +
    `4. VST 3 Plug-In Technology (VST3 builds via clap-wrapper)\n` +
    `   VST is a registered trademark of Steinberg Media Technologies GmbH.\n` +
    `   Note: Commercial distribution requires reviewing Steinberg VST3 licensing/trademark terms.\n\n` +
    `5. Scientific Reference Attribution\n` +
    `   DSP circuit modeling is based on published Wave Digital Filter theory, including:\n` +
    `   R. Kiiski, F. Esqueda, and V. Välimäki (DAFx / MXR Phase 90 WDF literature) and\n` +
    `   DAFx-24 MXR Phase 90 WDF circuit formulations. All C++ DSP code in this plugin is an\n` +
    `   original clean-room implementation.\n`
  );
}

function createZip(sourceDir: string, zipOutPath: string): void {
  if (existsSync(zipOutPath)) rmSync(zipOutPath, { force: true });
  if (osPlatform() === 'win32') {
    const ps = spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `Compress-Archive -Path "${sourceDir}" -DestinationPath "${zipOutPath}" -Force`,
      ],
      { stdio: 'inherit' }
    );
    if (ps.status !== 0) throw new Error('PowerShell Compress-Archive failed');
    return;
  }

  const pyScript = `
import os, sys, zipfile
src_dir = sys.argv[1]
zip_path = sys.argv[2]
root_name = os.path.basename(src_dir.rstrip('/'))
with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for root, dirs, files in os.walk(src_dir):
        dirs.sort()
        files.sort()
        for f in files:
            full = os.path.join(root, f)
            rel = os.path.relpath(full, os.path.dirname(src_dir))
            zf.write(full, rel)
`;
  const py = spawnSync('python3', ['-c', pyScript, sourceDir, zipOutPath], { stdio: 'inherit' });
  if (py.status !== 0) throw new Error('python3 zipfile creation failed');
}

function main() {
  const versionMeta: VersionManifest = JSON.parse(
    readFileSync('native/plugin/VERSION.json', 'utf-8')
  );
  const platformLabel = getArg('--platform') || defaultPlatformLabel();
  const outRoot = resolve(getArg('--out-dir') || 'dist-beta');
  const clapWrapperRef = getArg('--clap-wrapper-ref') || 'main';
  const gitCommit = resolveGitCommit();

  let clapInput = getArg('--clap');
  const vst3Input = getArg('--vst3');

  // If run locally with no --clap path, compile the Linux offline .clap binary automatically
  if (!clapInput) {
    const fallback = 'references/cache/wdf_phase90.clap';
    if (!existsSync(fallback)) {
      mkdirSync('references/cache', { recursive: true });
      execSync(
        `g++ -std=c++17 -O3 -shared -fPIC -fvisibility=hidden -fno-exceptions -fno-rtti ` +
          `-Wall -Wextra -Werror -Inative/plugin/offline_clap_compat -Inative/cpp -Inative/plugin ` +
          `native/plugin/wdf_phase90_clap.cpp native/plugin/gui/wdf_phase90_gui_platform.cpp ` +
          `-o ${fallback} -lm`,
        { stdio: 'inherit' }
      );
    }
    clapInput = fallback;
  }

  if (!existsSync(clapInput)) {
    throw new Error(`CLAP artifact not found: ${clapInput}`);
  }

  if (process.argv.includes('--vst3') && (!vst3Input || !existsSync(vst3Input))) {
    throw new Error('Requested VST3 artifact is missing');
  }
  const hasVst3 = Boolean(vst3Input);
  const bundleSlug = `Duna-Stereo-Phaser-${versionMeta.version}-${platformLabel}`;
  const stageDir = join(outRoot, bundleSlug);
  const zipPath = join(outRoot, `${bundleSlug}.zip`);

  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(join(stageDir, 'CLAP'), { recursive: true });

  // Copy CLAP artifact (file on Win/Linux or .clap bundle dir on macOS)
  const clapDestName = `${versionMeta.productName}.clap`;
  cpSync(clapInput, join(stageDir, 'CLAP', clapDestName), { recursive: true });

  // Copy VST3 bundle if supplied
  const formatsIncluded = ['CLAP'];
  if (hasVst3 && vst3Input) {
    mkdirSync(join(stageDir, 'VST3'), { recursive: true });
    const vst3DestName = `${versionMeta.productName}.vst3`;
    cpSync(vst3Input, join(stageDir, 'VST3', vst3DestName), { recursive: true });
    formatsIncluded.push('VST3');
  }

  // Write end-user documentation files inside the beta package
  writeFileSync(
    join(stageDir, 'INSTALL.txt'),
    makeInstallTxt(versionMeta, platformLabel, hasVst3),
    'utf-8'
  );
  writeFileSync(join(stageDir, 'QUICK_START.md'), makeQuickStartMd(versionMeta), 'utf-8');
  writeFileSync(
    join(stageDir, 'KNOWN_ISSUES.md'),
    makeKnownIssuesMd(versionMeta, platformLabel, hasVst3),
    'utf-8'
  );
  writeFileSync(
    join(stageDir, 'THIRD_PARTY_NOTICES.txt'),
    makeThirdPartyNotices(versionMeta, clapWrapperRef),
    'utf-8'
  );
  if (existsSync('docs/BETA_TEST_GUIDE_PT_BR.md')) {
    cpSync('docs/BETA_TEST_GUIDE_PT_BR.md', join(stageDir, 'BETA_TEST_GUIDE_PT_BR.md'));
  }

  if (existsSync('docs/BETA_FEEDBACK_TEMPLATE_PT_BR.md')) {
    cpSync('docs/BETA_FEEDBACK_TEMPLATE_PT_BR.md', join(stageDir, 'BETA_FEEDBACK_TEMPLATE_PT_BR.md'));
  }

  // Write BUILD_INFO.json
  const buildInfo = {
    productName: versionMeta.productName,
    pluginId: versionMeta.pluginId,
    version: versionMeta.version,
    numericVersion: versionMeta.numericVersion,
    platform: platformLabel,
    formatsIncluded,
    clapVersion: versionMeta.clapVersion,
    clapWrapperRef: hasVst3 ? clapWrapperRef : 'not-used-in-local-clap-only-build',
    gitCommit,
    builtAt: new Date().toISOString(),
    signed: false,
    notarized: false,
  };
  writeFileSync(join(stageDir, 'BUILD_INFO.json'), JSON.stringify(buildInfo, null, 2) + '\n', 'utf-8');

  // Compute SHA256SUMS.txt over all files currently staged
  const stagedFiles = walkFiles(stageDir);
  const checksumLines = stagedFiles.map((f) => {
    const rel = relative(stageDir, f).replace(/\\/g, '/');
    return `${sha256File(f)}  ${rel}`;
  });
  writeFileSync(join(stageDir, 'SHA256SUMS.txt'), checksumLines.join('\n') + '\n', 'utf-8');

  // Create clean .zip archive
  createZip(stageDir, zipPath);

  const zipBytes = statSync(zipPath).size;
  const zipSha256 = sha256File(zipPath);
  writeFileSync(
    `${zipPath}.sha256`,
    `${zipSha256}  ${basename(zipPath)}\n`,
    'utf-8'
  );

  console.log(`=== M6 Private Beta Package Created ===`);
  console.log(`Archive : ${zipPath} (${(zipBytes / 1024).toFixed(1)} KB)`);
  console.log(`SHA-256 : ${zipSha256}`);
  console.log(`Formats : ${formatsIncluded.join(', ')}`);
  console.log(`Files   : ${stagedFiles.length + 1} files staged (including SHA256SUMS.txt)`);
}

main();
