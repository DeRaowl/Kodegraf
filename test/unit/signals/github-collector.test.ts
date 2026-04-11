import { describe, it, expect, vi, beforeEach } from 'vitest';
import { checkGhAvailability, fetchPrData, fetchRecentPrs } from '../../../src/signals/github-collector.js';

// Mock child_process
vi.mock('node:child_process', () => ({
  execSync: vi.fn(),
}));

import { execSync } from 'node:child_process';
const mockExecSync = vi.mocked(execSync);

beforeEach(() => {
  vi.clearAllMocks();
});

// ── checkGhAvailability ──────────────────────────────────────────────

describe('checkGhAvailability', () => {
  it('returns available=true when gh is installed and authenticated', () => {
    mockExecSync.mockReturnValue(Buffer.from(''));
    const result = checkGhAvailability();
    expect(result.available).toBe(true);
    expect(result.reason).toBeUndefined();
  });

  it('returns available=false when gh is not installed', () => {
    mockExecSync.mockImplementation((cmd) => {
      if (typeof cmd === 'string' && cmd.includes('which gh')) {
        throw new Error('not found');
      }
      return Buffer.from('');
    });
    const result = checkGhAvailability();
    expect(result.available).toBe(false);
    expect(result.reason).toContain('not installed');
  });

  it('returns available=false when gh auth fails', () => {
    mockExecSync.mockImplementation((cmd) => {
      if (typeof cmd === 'string' && cmd.includes('auth status')) {
        throw new Error('not logged in');
      }
      return Buffer.from('');
    });
    const result = checkGhAvailability();
    expect(result.available).toBe(false);
    expect(result.reason).toContain('not authenticated');
  });
});

// ── fetchPrData ──────────────────────────────────────────────────────

describe('fetchPrData', () => {
  const samplePrView = {
    number: 42,
    state: 'MERGED',
    createdAt: '2026-03-01T10:00:00Z',
    mergedAt: '2026-03-02T15:00:00Z',
    additions: 100,
    deletions: 20,
    reviewDecision: 'APPROVED',
    reviews: [
      { state: 'CHANGES_REQUESTED' },
      { state: 'APPROVED' },
    ],
  };

  const sampleChecks = [
    { name: 'build', state: 'COMPLETED', conclusion: 'SUCCESS' },
    { name: 'test', state: 'COMPLETED', conclusion: 'SUCCESS' },
  ];

  it('fetches and parses PR data correctly', () => {
    mockExecSync.mockImplementation((cmd) => {
      const cmdStr = typeof cmd === 'string' ? cmd : cmd.toString();
      if (cmdStr.includes('gh pr view')) {
        return JSON.stringify(samplePrView);
      }
      if (cmdStr.includes('gh pr checks')) {
        return JSON.stringify(sampleChecks);
      }
      return '';
    });

    const result = fetchPrData(42);
    expect(result).not.toBeNull();
    expect(result!.number).toBe(42);
    expect(result!.state).toBe('MERGED');
    expect(result!.ciPassed).toBe(true);
    expect(result!.ciFixCycles).toBe(0);
    expect(result!.reviewCycles).toBe(1);
    expect(result!.additions).toBe(100);
    expect(result!.deletions).toBe(20);
    expect(result!.mergedAt).toBe('2026-03-02T15:00:00Z');
  });

  it('counts CI failures as fix cycles', () => {
    const failedChecks = [
      { name: 'build', state: 'COMPLETED', conclusion: 'SUCCESS' },
      { name: 'lint', state: 'COMPLETED', conclusion: 'FAILURE' },
      { name: 'test', state: 'COMPLETED', conclusion: 'FAILURE' },
    ];

    mockExecSync.mockImplementation((cmd) => {
      const cmdStr = typeof cmd === 'string' ? cmd : cmd.toString();
      if (cmdStr.includes('gh pr view')) {
        return JSON.stringify(samplePrView);
      }
      if (cmdStr.includes('gh pr checks')) {
        return JSON.stringify(failedChecks);
      }
      return '';
    });

    const result = fetchPrData(42);
    expect(result).not.toBeNull();
    expect(result!.ciPassed).toBe(false);
    expect(result!.ciFixCycles).toBe(2);
  });

  it('returns null when PR is not found', () => {
    mockExecSync.mockImplementation(() => {
      throw new Error('Could not resolve to a PullRequest');
    });

    const result = fetchPrData(9999);
    expect(result).toBeNull();
  });

  it('handles missing reviews gracefully', () => {
    const prNoReviews = { ...samplePrView, reviews: undefined };

    mockExecSync.mockImplementation((cmd) => {
      const cmdStr = typeof cmd === 'string' ? cmd : cmd.toString();
      if (cmdStr.includes('gh pr view')) {
        return JSON.stringify(prNoReviews);
      }
      if (cmdStr.includes('gh pr checks')) {
        return JSON.stringify([]);
      }
      return '';
    });

    const result = fetchPrData(42);
    expect(result).not.toBeNull();
    expect(result!.reviewCycles).toBe(0);
    expect(result!.ciPassed).toBeNull(); // no checks
  });
});

// ── fetchRecentPrs ───────────────────────────────────────────────────

describe('fetchRecentPrs', () => {
  it('fetches and returns multiple PRs', () => {
    const prList = [
      { number: 10, state: 'MERGED', createdAt: '2026-03-01T00:00:00Z', mergedAt: '2026-03-02T00:00:00Z', additions: 50, deletions: 10 },
      { number: 11, state: 'OPEN', createdAt: '2026-03-03T00:00:00Z', mergedAt: null, additions: 20, deletions: 5 },
    ];

    const prDetails: Record<number, object> = {
      10: { ...prList[0], reviewDecision: 'APPROVED', reviews: [] },
      11: { ...prList[1], reviewDecision: '', reviews: [] },
    };

    mockExecSync.mockImplementation((cmd) => {
      const cmdStr = typeof cmd === 'string' ? cmd : cmd.toString();
      if (cmdStr.includes('gh pr list')) {
        return JSON.stringify(prList);
      }
      if (cmdStr.includes('gh pr view')) {
        const match = cmdStr.match(/gh pr view (\d+)/);
        const num = match ? parseInt(match[1], 10) : 0;
        return JSON.stringify(prDetails[num] ?? prList[0]);
      }
      if (cmdStr.includes('gh pr checks')) {
        return JSON.stringify([]);
      }
      return '';
    });

    const results = fetchRecentPrs(2);
    expect(results).toHaveLength(2);
    expect(results[0].number).toBe(10);
    expect(results[1].number).toBe(11);
  });

  it('returns empty array on gh failure', () => {
    mockExecSync.mockImplementation(() => {
      throw new Error('gh failed');
    });

    const results = fetchRecentPrs();
    expect(results).toEqual([]);
  });
});
