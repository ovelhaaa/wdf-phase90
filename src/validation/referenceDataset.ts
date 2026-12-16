/**
 * M2.2 Reference Dataset Schema & Scientific Hierarchy Manager
 *
 * Scientific Evidence Hierarchy (strictly enforced in all M2 reports):
 *   Category 1: Analytical / Theoretical (exact circuit & WDF equations)
 *   Category 2: SPICE Circuit Simulation (LTspice / ngspice)
 *   Category 3: DAFx-24 Authors' Reference WDF Implementation (polimi-ispl)
 *   Category 4: Independent Reference Implementation (Faust vaeffects.lib)
 *   Category 5: Physical MXR Phase 90 Hardware Measurements
 *   Category 6: Qualitative Musical / Demo Material
 */

export type ScientificCategory = 1 | 2 | 3 | 4 | 5 | 6;

export const SCIENTIFIC_CATEGORY_LABELS: Readonly<Record<ScientificCategory, string>> = {
  1: 'Analytical / Theoretical Reference',
  2: 'SPICE Circuit Simulation Reference',
  3: 'DAFx-24 Authors WDF Reference (polimi-ispl)',
  4: 'Independent Implementation Reference (Faust vaeffects.lib)',
  5: 'Physical Hardware Measurement Reference',
  6: 'Qualitative Musical / Dry Test Audio',
};

export type ReferenceAvailabilityStatus =
  | 'available_in_repo'
  | 'available_local_cache'
  | 'not_fetched'
  | 'unavailable_tool'
  | 'unavailable_no_public_dataset';

export interface ReferenceAudioMetadata {
  format: string | null;
  sampleRate: number | null;
  channels: number | null;
  bitsPerSample: number | null;
  durationSec: number | null;
  normalization: string;
}

export interface ReferenceExperimentMetadata {
  lfoRateHz: number | null;
  lfoInitialPhaseKnown: boolean;
  lfoInitialPhase: number | null;
  inputAmplitudeNote: string;
  effectConfiguration: string;
}

export interface ReferenceEntry {
  id: string;
  title: string;
  category: ScientificCategory;
  categoryLabel: string;
  role: 'dry_input' | 'ltspice_output' | 'authors_wdf_output' | 'source_code' | 'spice_netlist' | 'faust_dsp' | 'hardware_placeholder';
  origin: string;
  url: string | null;
  license: string;
  redistributableInGit: boolean;
  /** Local relative path (either in references/ or gitignored references/cache/) */
  localPath: string | null;
  /** Paired dry input reference ID, if applicable */
  pairedDryInputId?: string;
  sha256Expected: string | null;
  referenceVersion: string;
  audio: ReferenceAudioMetadata;
  experiment: ReferenceExperimentMetadata;
  limitations: string[];
}

export interface ReferenceManifest {
  schemaVersion: string;
  project: string;
  updatedAt: string;
  licensingPolicy: string;
  entries: ReferenceEntry[];
}

export interface InspectedReferenceEntry extends ReferenceEntry {
  status: ReferenceAvailabilityStatus;
  fileExists: boolean;
  fileSizeBytes: number | null;
  sha256Actual: string | null;
  sha256Match: boolean | null;
  detectedAudio: ReferenceAudioMetadata | null;
  inspectionNotes: string[];
}

export function validateManifestSchema(manifest: ReferenceManifest): string[] {
  const errors: string[] = [];
  if (!manifest.schemaVersion) errors.push('Missing schemaVersion');
  if (!Array.isArray(manifest.entries) || manifest.entries.length === 0) {
    errors.push('Manifest entries must be a non-empty array');
    return errors;
  }
  const seenIds = new Set<string>();
  for (const entry of manifest.entries) {
    if (!entry.id) errors.push('Entry missing id');
    if (seenIds.has(entry.id)) errors.push(`Duplicate reference id: ${entry.id}`);
    seenIds.add(entry.id);
    if (![1, 2, 3, 4, 5, 6].includes(entry.category)) {
      errors.push(`Invalid category ${entry.category} for ${entry.id}`);
    }
    if (!entry.license) errors.push(`Missing license metadata for ${entry.id}`);
    if (!entry.origin) errors.push(`Missing origin metadata for ${entry.id}`);
  }
  return errors;
}
