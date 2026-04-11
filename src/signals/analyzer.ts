/**
 * Analysis engine — aggregates signals into session scorecards,
 * detects failure patterns, and ranks them by impact.
 *
 * Part of Kodegraf's self-improving loop (Unit 7).
 */

import type { SignalStore, CheckSignalRow, SessionRow } from './store.js';

// ── Public types ────────────────────────────────────────────────────

export interface SessionScorecard {
  sessionId: string;
  totalChecks: number;
  totalFailures: number;
  totalSelfCorrected: number;
  failureRate: number;
  selfCorrectionRate: number;
  ciPassed: boolean | null;
  qualityScore: number;
  failuresByCategory: Record<string, number>;
}

export interface FailurePattern {
  category: string;
  count: number;
  frequency: number;
  averageSeverity: number;
  impactScore: number;
  exampleMessage: string;
  affectedFiles: string[];
}

export interface QualityTrendPoint {
  sessionId: string;
  date: string;
  qualityScore: number;
}

export interface ImprovementDelta {
  recentAverage: number;
  previousAverage: number;
  deltaPercent: number;
  trend: 'improving' | 'declining' | 'stable' | 'insufficient_data';
}

// ── Severity weights ────────────────────────────────────────────────

const SEVERITY_WEIGHT: Record<string, number> = {
  error: 2,
  warning: 1,
};

function severityWeight(severity: string): number {
  return SEVERITY_WEIGHT[severity] ?? 1;
}

// ── Quality score computation ───────────────────────────────────────

function computeQualityScore(
  totalFailures: number,
  selfCorrectionRate: number,
  ciPassed: boolean | null,
): number {
  // failureRate bounded [0, 1] using soft normalization
  const failureRate = Math.min(totalFailures / 20, 1.0);
  const failureComponent = 1 - failureRate;

  if (ciPassed === null) {
    // Redistribute CI weight: 0.5 + 0.2 * (0.5/0.8) = 0.625, 0.3 + 0.2 * (0.3/0.8) = 0.375
    return failureComponent * 0.625 + selfCorrectionRate * 0.375;
  }

  const ciComponent = ciPassed ? 1.0 : 0.0;
  return failureComponent * 0.5 + selfCorrectionRate * 0.3 + ciComponent * 0.2;
}

// ── computeScorecard ────────────────────────────────────────────────

export function computeScorecard(
  signalStore: SignalStore,
  sessionId: string,
): SessionScorecard | null {
  const session = signalStore.getSession(sessionId);
  if (!session) return null;

  const signals = signalStore.getCheckSignals({ session_id: sessionId });
  const totalFailures = signals.length;
  const totalSelfCorrected = signals.filter(s => s.self_corrected === 1).length;

  // totalChecks: we only record failures, so estimate as failures + a baseline
  // For scoring purposes, totalChecks = totalFailures (what we observed)
  const totalChecks = totalFailures;

  const failureRate = Math.min(totalFailures / 20, 1.0);
  const selfCorrectionRate = totalFailures > 0
    ? totalSelfCorrected / totalFailures
    : 1.0; // no failures = perfect self-correction

  const ciPassed = session.ci_passed === null
    ? null
    : session.ci_passed === 1;

  const failuresByCategory: Record<string, number> = {};
  for (const signal of signals) {
    failuresByCategory[signal.check_type] = (failuresByCategory[signal.check_type] ?? 0) + 1;
  }

  const qualityScore = computeQualityScore(totalFailures, selfCorrectionRate, ciPassed);

  // Persist computed quality score back to the session
  signalStore.updateSession(sessionId, { quality_score: qualityScore });

  return {
    sessionId,
    totalChecks,
    totalFailures,
    totalSelfCorrected,
    failureRate,
    selfCorrectionRate,
    ciPassed,
    qualityScore,
    failuresByCategory,
  };
}

// ── detectPatterns ──────────────────────────────────────────────────

export function detectPatterns(
  signalStore: SignalStore,
  options: { days?: number; limit?: number } = {},
): FailurePattern[] {
  const { days = 30, limit = 10 } = options;

  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const allSignals = signalStore.getCheckSignals({});

  // Filter to signals within the date range
  const filtered = allSignals.filter(s => s.detected_at >= cutoff);

  // Count distinct sessions in range for frequency calculation
  const sessionIds = new Set(filtered.map(s => s.session_id).filter(Boolean));
  const sessionCount = Math.max(sessionIds.size, 1);

  // Group by check_type
  const groups = new Map<string, CheckSignalRow[]>();
  for (const signal of filtered) {
    const group = groups.get(signal.check_type) ?? [];
    group.push(signal);
    groups.set(signal.check_type, group);
  }

  const patterns: FailurePattern[] = [];
  for (const [category, signals] of groups) {
    const count = signals.length;
    const frequency = count / sessionCount;

    const totalSeverityWeight = signals.reduce((sum, s) => sum + severityWeight(s.severity), 0);
    const averageSeverity = totalSeverityWeight / count;
    const impactScore = count * averageSeverity;

    // Most recent message as example (signals are already ordered by detected_at DESC)
    const exampleMessage = signals[0].message ?? '';

    // Unique affected files
    const affectedFiles = [...new Set(signals.map(s => s.file_path))].sort();

    patterns.push({
      category,
      count,
      frequency,
      averageSeverity,
      impactScore,
      exampleMessage,
      affectedFiles,
    });
  }

  // Sort by impactScore DESC, then count DESC, then alphabetical category for ties
  patterns.sort((a, b) => {
    if (b.impactScore !== a.impactScore) return b.impactScore - a.impactScore;
    if (b.count !== a.count) return b.count - a.count;
    return a.category.localeCompare(b.category);
  });

  return patterns.slice(0, limit);
}

// ── getQualityTrend ─────────────────────────────────────────────────

export function getQualityTrend(
  signalStore: SignalStore,
  options: { days?: number; limit?: number } = {},
): QualityTrendPoint[] {
  const { days = 30, limit = 50 } = options;

  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const sessions = signalStore.getRecentSessions(limit);

  return sessions
    .filter(s => s.quality_score !== null && s.started_at !== null && s.started_at >= cutoff)
    .sort((a, b) => (a.started_at ?? '').localeCompare(b.started_at ?? ''))
    .map(s => ({
      sessionId: s.id,
      date: (s.started_at ?? '').slice(0, 10),
      qualityScore: s.quality_score!,
    }));
}

// ── getImprovementDelta ─────────────────────────────────────────────

export function getImprovementDelta(signalStore: SignalStore): ImprovementDelta {
  const sessions = signalStore.getRecentSessions(10)
    .filter(s => s.quality_score !== null)
    .sort((a, b) => (a.started_at ?? '').localeCompare(b.started_at ?? ''));

  if (sessions.length < 5) {
    return {
      recentAverage: 0,
      previousAverage: 0,
      deltaPercent: 0,
      trend: 'insufficient_data',
    };
  }

  // Split: older half = previous, newer half = recent
  const midpoint = Math.floor(sessions.length / 2);
  const previousSessions = sessions.slice(0, midpoint);
  const recentSessions = sessions.slice(midpoint);

  const avg = (arr: SessionRow[]) =>
    arr.reduce((sum, s) => sum + (s.quality_score ?? 0), 0) / arr.length;

  const previousAverage = avg(previousSessions);
  const recentAverage = avg(recentSessions);

  const deltaPercent = ((recentAverage - previousAverage) / Math.max(previousAverage, 0.01)) * 100;

  let trend: ImprovementDelta['trend'];
  if (deltaPercent > 5) {
    trend = 'improving';
  } else if (deltaPercent < -5) {
    trend = 'declining';
  } else {
    trend = 'stable';
  }

  return { recentAverage, previousAverage, deltaPercent, trend };
}
