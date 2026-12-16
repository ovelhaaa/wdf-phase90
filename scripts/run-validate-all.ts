/**
 * M2 / M3 Unified Offline-Safe Validation Orchestrator (`npm run validate:all`)
 *
 * Runs reference integrity inspection, hardened reference validation, modulation
 * analysis, core throughput benchmarks, and M3 real-time render-quantum benchmarks,
 * writing master summaries to:
 *   - reports/m2-validation-summary.json (backwards compatible)
 *   - reports/m3-validation-summary.json (M3 consolidated summary)
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { inspectReferences } from './inspect-references';
import { runReferenceValidation } from './run-reference-validation';
import { runModulationAnalysis } from './run-modulation-analysis';
import { runPerformanceBenchmarks } from './run-performance-benchmark';
import { runRealtimeBenchmarks } from './run-realtime-benchmark';

function main() {
  console.log('=== Running M3 Unified Validation Pipeline (validate:all) ===');
  const manifestReport = inspectReferences();
  const refValidation = runReferenceValidation({ strictExternal: false });
  const modAnalysis = runModulationAnalysis();
  const perfReport = runPerformanceBenchmarks();
  const rtPerfReport = runRealtimeBenchmarks();

  const totalFailed =
    refValidation.summary.failed +
    modAnalysis.summary.failed +
    manifestReport.integrityFailures.length +
    manifestReport.schemaErrors.length;

  const m2Summary = {
    schemaVersion: '2.0.0',
    generatedAt: new Date().toISOString(),
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    overallStatus: totalFailed === 0 ? 'pass_with_explicit_unavailable_refs' : 'failed',
    artifactsGenerated: [
      'reports/m2-reference-manifest.json',
      'reports/m2-jfet-equivalence.json',
      'reports/m2-reference-validation.json',
      'reports/m2-modulation-analysis.json',
      'reports/m2-performance-report.json',
      'reports/m2-validation-summary.json',
    ],
    referenceManifestSummary: manifestReport.summary,
    toolchains: manifestReport.toolchains,
    referenceValidationSummary: refValidation.summary,
    modulationAnalysisSummary: modAnalysis.summary,
    performanceHighlights: perfReport.highlights,
    unavailableReferences: refValidation.unavailableReferences,
  };

  const m3Summary = {
    schemaVersion: '3.0.0',
    generatedAt: new Date().toISOString(),
    runtime: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    overallStatus: totalFailed === 0 ? 'pass_with_explicit_unavailable_refs' : 'failed',
    artifactsGenerated: [
      'reports/m2-reference-manifest.json',
      'reports/m2-jfet-equivalence.json',
      'reports/m2-reference-validation.json',
      'reports/m2-modulation-analysis.json',
      'reports/m2-performance-report.json',
      'reports/m3-regression-report.json',
      'reports/m3-realtime-performance.json',
      'reports/m3-validation-summary.json',
    ],
    manifestSchemaErrors: manifestReport.schemaErrors.length,
    manifestIntegrityFailures: manifestReport.integrityFailures.length,
    referenceManifestSummary: manifestReport.summary,
    toolchains: manifestReport.toolchains,
    referenceValidationSummary: refValidation.summary,
    modulationAnalysisSummary: modAnalysis.summary,
    coreThroughputHighlights: perfReport.highlights,
    realtimeAdapterHighlights: rtPerfReport.highlights,
    browserAudioThreadStatus: rtPerfReport.browserAudioThreadMetrics.status,
    unavailableReferences: refValidation.unavailableReferences,
  };

  const m2OutPath = 'reports/m2-validation-summary.json';
  const m3OutPath = 'reports/m3-validation-summary.json';
  mkdirSync(dirname(m2OutPath), { recursive: true });
  writeFileSync(m2OutPath, JSON.stringify(m2Summary, null, 2) + '\n', 'utf-8');
  writeFileSync(m3OutPath, JSON.stringify(m3Summary, null, 2) + '\n', 'utf-8');

  console.log('Reference validation:', refValidation.summary);
  console.log('Modulation analysis :', modAnalysis.summary);
  console.log('Core throughput     :', perfReport.highlights);
  console.log('RT adapter quanta   :', rtPerfReport.highlights);
  console.log(`Saved master summaries to ${m2OutPath} and ${m3OutPath}`);

  if (totalFailed > 0) {
    process.exitCode = 1;
  }
}

main();
