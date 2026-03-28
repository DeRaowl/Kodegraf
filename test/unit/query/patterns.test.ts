import { describe, it, expect } from 'vitest';
import { QUERY_PATTERNS, type QueryIntent } from '../../../src/query/patterns.js';

/**
 * Helper: find the first matching pattern for a given input.
 */
function matchInput(input: string): { intent: QueryIntent; subject: string | null } | null {
  const normalized = input.toLowerCase().trim();
  for (const pattern of QUERY_PATTERNS) {
    const match = normalized.match(pattern.regex);
    if (match) {
      const subject = match.groups?.subject?.trim() || null;
      if (pattern.requiresSubject && !subject) continue;
      return { intent: pattern.intent, subject };
    }
  }
  return null;
}

describe('Query Patterns', () => {
  describe('dependents patterns', () => {
    it('matches "what depends on auth"', () => {
      const result = matchInput('what depends on auth');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('dependents');
      expect(result!.subject).toBe('auth');
    });

    it('matches "who uses auth"', () => {
      const result = matchInput('who uses auth');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('dependents');
      expect(result!.subject).toBe('auth');
    });

    it('matches "what uses src/auth.ts"', () => {
      const result = matchInput('what uses src/auth.ts');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('dependents');
      expect(result!.subject).toBe('src/auth.ts');
    });

    it('matches "who imports auth"', () => {
      const result = matchInput('who imports auth');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('dependents');
      expect(result!.subject).toBe('auth');
    });

    it('matches "dependents of auth"', () => {
      const result = matchInput('dependents of auth');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('dependents');
      expect(result!.subject).toBe('auth');
    });
  });

  describe('deps patterns', () => {
    it('matches "what does auth use"', () => {
      const result = matchInput('what does auth use');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('deps');
      expect(result!.subject).toBe('auth');
    });

    it('matches "auth depends on"', () => {
      const result = matchInput('auth depends on');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('deps');
      expect(result!.subject).toBe('auth');
    });

    it('matches "dependencies of billing"', () => {
      const result = matchInput('dependencies of billing');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('deps');
      expect(result!.subject).toBe('billing');
    });

    it('matches "imports of auth"', () => {
      const result = matchInput('imports of auth');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('deps');
      expect(result!.subject).toBe('auth');
    });

    it('matches "deps of auth"', () => {
      const result = matchInput('deps of auth');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('deps');
      expect(result!.subject).toBe('auth');
    });
  });

  describe('enum_values patterns', () => {
    it('matches "valid values for UserRole"', () => {
      const result = matchInput('valid values for UserRole');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('enum_values');
      expect(result!.subject).toBe('userrole');
    });

    it('matches "enum values of UserRole"', () => {
      const result = matchInput('enum values of UserRole');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('enum_values');
      expect(result!.subject).toBe('userrole');
    });

    it('matches "possible values for Status"', () => {
      const result = matchInput('possible values for Status');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('enum_values');
      expect(result!.subject).toBe('status');
    });
  });

  describe('routes patterns', () => {
    it('matches "endpoints for auth"', () => {
      const result = matchInput('endpoints for auth');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('routes');
      expect(result!.subject).toBe('auth');
    });

    it('matches "routes in billing"', () => {
      const result = matchInput('routes in billing');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('routes');
      expect(result!.subject).toBe('billing');
    });
  });

  describe('recent patterns', () => {
    it('matches "what changed recently"', () => {
      const result = matchInput('what changed recently');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('recent');
    });

    it('matches "recently modified"', () => {
      const result = matchInput('recently modified');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('recent');
    });

    it('matches "recent files"', () => {
      const result = matchInput('recent files');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('recent');
    });

    it('matches "what changed"', () => {
      const result = matchInput('what changed');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('recent');
    });
  });

  describe('gaps patterns', () => {
    it('matches "no tests"', () => {
      const result = matchInput('no tests');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('gaps');
    });

    it('matches "untested files"', () => {
      const result = matchInput('untested files');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('gaps');
    });

    it('matches "coverage gaps"', () => {
      const result = matchInput('coverage gaps');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('gaps');
    });

    it('matches "missing tests"', () => {
      const result = matchInput('missing tests');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('gaps');
    });
  });

  describe('cycles patterns', () => {
    it('matches "circular dependencies"', () => {
      const result = matchInput('circular dependencies');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('cycles');
    });

    it('matches "cycles"', () => {
      const result = matchInput('cycles');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('cycles');
    });

    it('matches "circular deps"', () => {
      const result = matchInput('circular deps');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('cycles');
    });

    it('matches "dependency cycles"', () => {
      const result = matchInput('dependency cycles');
      expect(result).not.toBeNull();
      expect(result!.intent).toBe('cycles');
    });
  });

  describe('no match (fallback to search)', () => {
    it('returns null for unrecognized queries', () => {
      expect(matchInput('requireAuth')).toBeNull();
    });

    it('returns null for random text', () => {
      expect(matchInput('where is the config file')).toBeNull();
    });
  });
});
