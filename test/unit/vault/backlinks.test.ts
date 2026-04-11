import { describe, it, expect } from 'vitest';
import {
  resolveBacklinks,
  qualifyName,
  findAmbiguousNames,
  buildBacklinkContext,
} from '../../../src/vault/backlinks.js';

describe('resolveBacklinks', () => {
  it('preserves links that match known slugs', () => {
    const known = new Set(['src-lib-auth.server.ts', 'User']);
    const content = 'Depends on [[src-lib-auth.server.ts]] and [[User]]';
    const result = resolveBacklinks(content, known);
    expect(result).toBe('Depends on [[src-lib-auth.server.ts]] and [[User]]');
  });

  it('leaves unknown links as-is (broken links in Obsidian)', () => {
    const known = new Set(['src-lib-auth.server.ts']);
    const content = 'Depends on [[nonexistent-module]]';
    const result = resolveBacklinks(content, known);
    expect(result).toBe('Depends on [[nonexistent-module]]');
  });

  it('strips qualifier if base name is known', () => {
    const known = new Set(['User']);
    const content = 'See [[User (type)]]';
    const result = resolveBacklinks(content, known);
    expect(result).toBe('See [[User]]');
  });

  it('handles content with no links', () => {
    const known = new Set(['foo']);
    const content = 'No links here.';
    const result = resolveBacklinks(content, known);
    expect(result).toBe('No links here.');
  });

  it('handles multiple links in one line', () => {
    const known = new Set(['A', 'B']);
    const content = '[[A]] and [[B]] and [[C]]';
    const result = resolveBacklinks(content, known);
    expect(result).toBe('[[A]] and [[B]] and [[C]]');
  });
});

describe('qualifyName', () => {
  it('returns plain name when not ambiguous', () => {
    const ambiguous = new Set<string>();
    expect(qualifyName('User', 'type', ambiguous)).toBe('User');
  });

  it('returns qualified name when ambiguous', () => {
    const ambiguous = new Set(['User']);
    expect(qualifyName('User', 'type', ambiguous)).toBe('User (type)');
  });

  it('includes the node type in qualification', () => {
    const ambiguous = new Set(['Config']);
    expect(qualifyName('Config', 'interface', ambiguous)).toBe('Config (interface)');
  });
});

describe('findAmbiguousNames', () => {
  it('returns empty set when no duplicates', () => {
    const entries = [
      { name: 'User', type: 'type' },
      { name: 'UserRole', type: 'enum' },
    ];
    const result = findAmbiguousNames(entries);
    expect(result.size).toBe(0);
  });

  it('finds names that appear in multiple types', () => {
    const entries = [
      { name: 'User', type: 'type' },
      { name: 'User', type: 'class' },
      { name: 'UserRole', type: 'enum' },
    ];
    const result = findAmbiguousNames(entries);
    expect(result.has('User')).toBe(true);
    expect(result.has('UserRole')).toBe(false);
  });

  it('does not flag duplicates within the same type', () => {
    const entries = [
      { name: 'User', type: 'type' },
      { name: 'User', type: 'type' },
    ];
    const result = findAmbiguousNames(entries);
    expect(result.size).toBe(0);
  });
});

describe('buildBacklinkContext', () => {
  it('builds context from known slugs', () => {
    const slugs = new Set(['src-lib-auth.server.ts', 'User', 'auth']);
    const ctx = buildBacklinkContext(slugs);
    expect(ctx.knownSlugs).toBe(slugs);
    expect(ctx.nameToSlugs.get('User')).toEqual(['User']);
  });
});
