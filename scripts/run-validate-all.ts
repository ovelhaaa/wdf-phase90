/**
 * M2 Unified Validation Orchestrator (`npm run validate:all`)
 *
 * Runs offline-safe inspection, reference validation, modulation analysis, and
 * performance benchmarks, writing the master summary to reports/m2-validation-summary.json.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { inspectReferences } from './inspect-references';
import { runReferenceValidation } from './run-reference-validation';
import { runModulationAnalysis } from './run-modulation-analysis';
import { runPerformanceBenchmarks } from './run-performance-benchmark';

function main() {
  console.log('=== Running M2 Unified Validation Pipeline (validate:all) ===');
  const manifestReport = inspectReferences();
  const refValidation = runReferenceValidation();
  const modAnalysis = runModulationAnalysis();
  const perfReport = runPerformanceBenchmarks();

  const totalFailed = refValidation.summary.failed + modAnalysis.summary.failed;

  const summary = {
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

  const outPath = 'reports/m2-validation-summary.json';
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n', 'utf-8');

  console.log('Reference validation:', refValidation.summary);
  console.log('Modulation analysis:', modAnalysis.summary);
  console.log('Performance highlights:', perfReport.highlights);
  console.log(`Saved master summary to ${outPath}`);

  if (totalFailed > 0) {
    process.exitCode = 1;
  }
}

main();
