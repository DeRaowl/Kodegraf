import { describe, it, expect } from 'vitest';
import { toSlug, toVaultLink } from '../../../src/vault/slug.js';

describe('toSlug', () => {
  it('replaces / with -', () => {
    expect(toSlug('src/lib/auth.server.ts')).toBe('src-lib-auth.server.ts');
  });

  it('keeps dots in filenames', () => {
    expect(toSlug('src/lib/db.server.ts')).toBe('src-lib-db.server.ts');
  });

  it('handles deeply nested paths', () => {
    expect(toSlug('src/routes/api/billing/create-charge.ts')).toBe(
      'src-routes-api-billing-create-charge.ts',
    );
  });

  it('handles root-level files', () => {
    expect(toSlug('index.ts')).toBe('index.ts');
  });

  it('handles files with multiple dots', () => {
    expect(toSlug('src/auth.spec.test.ts')).toBe('src-auth.spec.test.ts');
  });

  it('preserves hyphens already in the path', () => {
    expect(toSlug('src/my-module/file.ts')).toBe('src-my-module-file.ts');
  });

  it('handles empty string', () => {
    expect(toSlug('')).toBe('');
  });
});

describe('toVaultLink', () => {
  it('wraps name in double brackets', () => {
    expect(toVaultLink('src-lib-auth.server.ts')).toBe('[[src-lib-auth.server.ts]]');
  });

  it('works with simple names', () => {
    expect(toVaultLink('User')).toBe('[[User]]');
  });

  it('works with qualified names', () => {
    expect(toVaultLink('User (type)')).toBe('[[User (type)]]');
  });
});
