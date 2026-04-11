/**
 * GitHub signal collector — fetches CI outcomes and PR lifecycle data via `gh` CLI.
 */

import { execSync } from 'node:child_process';

// ── Types ────────────────────────────────────────────────────────────

export interface GhAvailability {
  available: boolean;
  reason?: string;
}

export interface PrData {
  number: number;
  state: string;
  createdAt: string;
  mergedAt: string | null;
  ciPassed: boolean | null;
  ciFixCycles: number;
  reviewCycles: number;
  additions: number;
  deletions: number;
}

interface GhPrView {
  number: number;
  state: string;
  createdAt: string;
  mergedAt: string | null;
  additions: number;
  deletions: number;
  reviewDecision: string;
  reviews?: Array<{ state: string }>;
}

interface GhCheck {
  name: string;
  state: string;
  conclusion: string;
}

// ── Availability ─────────────────────────────────────────────────────

export function checkGhAvailability(): GhAvailability {
  try {
    execSync('which gh', { stdio: 'pipe' });
  } catch {
    return { available: false, reason: 'gh CLI is not installed. Install from https://cli.github.com' };
  }

  try {
    execSync('gh auth status', { stdio: 'pipe' });
  } catch {
    return { available: false, reason: 'gh CLI is not authenticated. Run `gh auth login` first.' };
  }

  return { available: true };
}

// ── Single PR ────────────────────────────────────────────────────────

export function fetchPrData(prNumber: number): PrData | null {
  try {
    // Fetch PR metadata
    const prJson = execSync(
      `gh pr view ${prNumber} --json number,state,createdAt,mergedAt,additions,deletions,reviewDecision,reviews`,
      { stdio: 'pipe', encoding: 'utf-8' },
    );
    const pr = JSON.parse(prJson) as GhPrView;

    // Fetch CI checks
    let ciPassed: boolean | null = null;
    let ciFixCycles = 0;
    try {
      const checksJson = execSync(
        `gh pr checks ${prNumber} --json name,state,conclusion`,
        { stdio: 'pipe', encoding: 'utf-8' },
      );
      const checks = JSON.parse(checksJson) as GhCheck[];
      if (checks.length > 0) {
        ciPassed = checks.every(c => c.conclusion === 'SUCCESS' || c.conclusion === 'success');
        ciFixCycles = checks.filter(c =>
          c.conclusion === 'FAILURE' || c.conclusion === 'failure',
        ).length;
      }
    } catch {
      // PR may not have checks configured — leave as null
    }

    // Count review cycles (CHANGES_REQUESTED reviews)
    const reviews = pr.reviews ?? [];
    const reviewCycles = reviews.filter(
      r => r.state === 'CHANGES_REQUESTED',
    ).length;

    return {
      number: pr.number,
      state: pr.state,
      createdAt: pr.createdAt,
      mergedAt: pr.mergedAt ?? null,
      ciPassed,
      ciFixCycles,
      reviewCycles,
      additions: pr.additions,
      deletions: pr.deletions,
    };
  } catch {
    return null;
  }
}

// ── Recent PRs ───────────────────────────────────────────────────────

export function fetchRecentPrs(limit: number = 5): PrData[] {
  try {
    const listJson = execSync(
      `gh pr list --state all --limit ${limit} --json number,state,createdAt,mergedAt,additions,deletions`,
      { stdio: 'pipe', encoding: 'utf-8' },
    );
    const prs = JSON.parse(listJson) as GhPrView[];

    const results: PrData[] = [];
    for (const pr of prs) {
      // Fetch full data for each PR (includes checks + reviews)
      const full = fetchPrData(pr.number);
      if (full) {
        results.push(full);
      }
    }
    return results;
  } catch {
    return [];
  }
}
