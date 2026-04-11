import { describe, it, expect } from 'vitest';
import { classifyQuery } from '../../../src/query/classifier.js';

describe('classifyQuery', () => {
  // ── Dependents intent ────────────────────────────────────────────

  describe('dependents intent', () => {
    it('classifies "what depends on auth"', () => {
      const result = classifyQuery('what depends on auth');
      expect(result.intent).toBe('dependents');
      expect(result.subject).toBe('auth');
    });

    it('classifies "who uses auth"', () => {
      const result = classifyQuery('who uses auth');
      expect(result.intent).toBe('dependents');
      expect(result.subject).toBe('auth');
    });

    it('classifies "what imports src/auth.ts"', () => {
      const result = classifyQuery('what imports src/auth.ts');
      expect(result.intent).toBe('dependents');
      expect(result.subject).toBe('src/auth.ts');
    });

    it('preserves original input', () => {
      const result = classifyQuery('What Depends On Auth');
      expect(result.originalInput).toBe('What Depends On Auth');
      expect(result.intent).toBe('dependents');
      expect(result.subject).toBe('auth');
    });
  });

  // ── Deps intent ──────────────────────────────────────────────────

  describe('deps intent', () => {
    it('classifies "what does auth use"', () => {
      const result = classifyQuery('what does auth use');
      expect(result.intent).toBe('deps');
      expect(result.subject).toBe('auth');
    });

    it('classifies "dependencies of billing"', () => {
      const result = classifyQuery('dependencies of billing');
      expect(result.intent).toBe('deps');
      expect(result.subject).toBe('billing');
    });

    it('classifies "auth depends on"', () => {
      const result = classifyQuery('auth depends on');
      expect(result.intent).toBe('deps');
      expect(result.subject).toBe('auth');
    });
  });

  // ── Enum values intent ───────────────────────────────────────────

  describe('enum_values intent', () => {
    it('classifies "valid values for UserRole"', () => {
      const result = classifyQuery('valid values for UserRole');
      expect(result.intent).toBe('enum_values');
      expect(result.subject).toBe('userrole');
    });

    it('classifies "enum values of UserRole"', () => {
      const result = classifyQuery('enum values of UserRole');
      expect(result.intent).toBe('enum_values');
      expect(result.subject).toBe('userrole');
    });

    it('classifies "possible values for Status"', () => {
      const result = classifyQuery('possible values for Status');
      expect(result.intent).toBe('enum_values');
      expect(result.subject).toBe('status');
    });
  });

  // ── Routes intent ────────────────────────────────────────────────

  describe('routes intent', () => {
    it('classifies "endpoints for auth"', () => {
      const result = classifyQuery('endpoints for auth');
      expect(result.intent).toBe('routes');
      expect(result.subject).toBe('auth');
    });

    it('classifies "routes in billing"', () => {
      const result = classifyQuery('routes in billing');
      expect(result.intent).toBe('routes');
      expect(result.subject).toBe('billing');
    });
  });

  // ── Recent intent ────────────────────────────────────────────────

  describe('recent intent', () => {
    it('classifies "what changed recently"', () => {
      const result = classifyQuery('what changed recently');
      expect(result.intent).toBe('recent');
      expect(result.subject).toBeNull();
    });

    it('classifies "recently modified"', () => {
      const result = classifyQuery('recently modified');
      expect(result.intent).toBe('recent');
    });

    it('classifies "recent files"', () => {
      const result = classifyQuery('recent files');
      expect(result.intent).toBe('recent');
    });
  });

  // ── Gaps intent ──────────────────────────────────────────────────

  describe('gaps intent', () => {
    it('classifies "no tests"', () => {
      const result = classifyQuery('no tests');
      expect(result.intent).toBe('gaps');
    });

    it('classifies "untested files"', () => {
      const result = classifyQuery('untested files');
      expect(result.intent).toBe('gaps');
    });

    it('classifies "coverage gaps"', () => {
      const result = classifyQuery('coverage gaps');
      expect(result.intent).toBe('gaps');
    });

    it('classifies "missing tests"', () => {
      const result = classifyQuery('missing tests');
      expect(result.intent).toBe('gaps');
    });
  });

  // ── Cycles intent ────────────────────────────────────────────────

  describe('cycles intent', () => {
    it('classifies "circular dependencies"', () => {
      const result = classifyQuery('circular dependencies');
      expect(result.intent).toBe('cycles');
    });

    it('classifies "cycles"', () => {
      const result = classifyQuery('cycles');
      expect(result.intent).toBe('cycles');
    });
  });

  // ── Search fallback ──────────────────────────────────────────────

  describe('search fallback', () => {
    it('falls back to search for "requireAuth"', () => {
      const result = classifyQuery('requireAuth');
      expect(result.intent).toBe('search');
      expect(result.subject).toBe('requireauth');
    });

    it('falls back to search for unrecognized queries', () => {
      const result = classifyQuery('where is the config file');
      expect(result.intent).toBe('search');
      expect(result.subject).toBe('where is the config file');
    });

    it('falls back to search for plain symbol names', () => {
      const result = classifyQuery('Session');
      expect(result.intent).toBe('search');
      expect(result.subject).toBe('session');
    });
  });

  // ── Edge cases ───────────────────────────────────────────────────

  describe('edge cases', () => {
    it('handles extra whitespace', () => {
      const result = classifyQuery('  what  depends  on  auth  ');
      expect(result.intent).toBe('dependents');
    });

    it('handles case insensitivity', () => {
      const result = classifyQuery('WHAT DEPENDS ON AUTH');
      expect(result.intent).toBe('dependents');
      expect(result.subject).toBe('auth');
    });

    it('handles empty input', () => {
      const result = classifyQuery('');
      expect(result.intent).toBe('search');
      expect(result.subject).toBeNull();
    });
  });
});
