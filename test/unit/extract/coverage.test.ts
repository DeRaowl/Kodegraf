import { describe, it, expect } from 'vitest';
import { applyPattern } from '../../../src/extract/coverage.js';

describe('applyPattern', () => {
  it('matches a simple source pattern and produces test path', () => {
    const result = applyPattern(
      'src/core/graph.ts',
      'src/{path}/{name}.ts',
      '__tests__/{path}/{name}.spec.ts',
    );
    expect(result).toBe('__tests__/core/graph.spec.ts');
  });

  it('handles nested paths', () => {
    const result = applyPattern(
      'src/extract/parsers/typescript.ts',
      'src/{path}/{name}.ts',
      '__tests__/{path}/{name}.spec.ts',
    );
    expect(result).toBe('__tests__/extract/parsers/typescript.spec.ts');
  });

  it('returns null when pattern does not match', () => {
    const result = applyPattern(
      'lib/utils/hash.ts',
      'src/{path}/{name}.ts',
      '__tests__/{path}/{name}.spec.ts',
    );
    expect(result).toBeNull();
  });

  it('handles different extensions', () => {
    const result = applyPattern(
      'src/components/Button.tsx',
      'src/{path}/{name}.tsx',
      'test/{path}/{name}.test.tsx',
    );
    expect(result).toBe('test/components/Button.test.tsx');
  });

  it('handles backslash normalization', () => {
    const result = applyPattern(
      'src\\core\\graph.ts',
      'src/{path}/{name}.ts',
      '__tests__/{path}/{name}.spec.ts',
    );
    expect(result).toBe('__tests__/core/graph.spec.ts');
  });

  it('handles single-segment paths', () => {
    const result = applyPattern(
      'src/index.ts',
      'src/{name}.ts',
      '__tests__/{name}.spec.ts',
    );
    expect(result).toBe('__tests__/index.spec.ts');
  });
});
