/**
 * M2 Structured Scientific Validation Report Envelope
 *
 * Ensures every JSON report written under reports/m2-*.json carries:
 * - Report schema version & timestamp
 * - Runtime environment info
 * - Full effective DSP configuration snapshot (never just a profile name)
 * - Methodology, explicit formulas/units, tolerances, pass/fail status
 * - Explicit limitations & unavailable references list
 */

import { WDFConfigurationSnapshot } from '../dsp/wdfPhase90';

export interface ValidationCheckResult {
  id: string;
  category: 1 | 2 | 3 | 4 | 5 | 6;
  name: string;
  status: 'pass' | 'warn' | 'fail' | 'unavailable' | 'inconclusive';
  measuredValue: number | string | null;
  expectedOrTolerance: string;
  units: string;
  notes: string;
}

export interface ValidationReportEnvelope<TPayload = unknown> {
  schemaVersion: '2.0.0';
  reportType: string;
  generatedAt: string;
  runtime: {
    nodeVersion: string;
    platform: string;
    arch: string;
  };
  dspConfiguration: WDFConfigurationSnapshot | null;
  methodology: string[];
  tolerances: Record<string, string>;
  checks: ValidationCheckResult[];
  summary: {
    totalChecks: number;
    passed: number;
    warned: number;
    failed: number;
    unavailable: number;
    inconclusive: number;
  };
  limitations: string[];
  unavailableReferences: Array<{
    id: string;
    reason: string;
    remediation: string;
  }>;
  data: TPayload;
}

export function buildValidationReport<TPayload>(params: {
  reportType: string;
  runtime: { nodeVersion: string; platform: string; arch: string };
  dspConfiguration: WDFConfigurationSnapshot | null;
  methodology: string[];
  tolerances: Record<string, string>;
  checks: ValidationCheckResult[];
  limitations: string[];
  unavailableReferences: Array<{ id: string; reason: string; remediation: string }>;
  data: TPayload;
}): ValidationReportEnvelope<TPayload> {
  const counts = {
    totalChecks: params.checks.length,
    passed: 0,
    warned: 0,
    failed: 0,
    unavailable: 0,
    inconclusive: 0,
  };
  for (const c of params.checks) {
    if (c.status === 'pass') counts.passed++;
    else if (c.status === 'warn') counts.warned++;
    else if (c.status === 'fail') counts.failed++;
    else if (c.status === 'unavailable') counts.unavailable++;
    else if (c.status === 'inconclusive') counts.inconclusive++;
  }

  return {
    schemaVersion: '2.0.0',
    reportType: params.reportType,
    generatedAt: new Date().toISOString(),
    runtime: params.runtime,
    dspConfiguration: params.dspConfiguration,
    methodology: params.methodology,
    tolerances: params.tolerances,
    checks: params.checks,
    summary: counts,
    limitations: params.limitations,
    unavailableReferences: params.unavailableReferences,
    data: params.data,
  };
}
