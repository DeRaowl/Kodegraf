import { describe, it, expect } from 'vitest';
import { generateNodeId } from '../../../src/utils/hash.js';

describe('generateNodeId', () => {
  it('returns a 16 hex char string', () => {
    const id = generateNodeId('function', 'src/lib/auth.ts::requireAuth');
    expect(id).toHaveLength(16);
    expect(id).toMatch(/^[0-9a-f]{16}$/);
  });

  it('is deterministic (same input produces same output)', () => {
    const id1 = generateNodeId('function', 'src/lib/auth.ts::requireAuth');
    const id2 = generateNodeId('function', 'src/lib/auth.ts::requireAuth');
    expect(id1).toBe(id2);
  });

  it('produces different IDs for different types', () => {
    const id1 = generateNodeId('function', 'src/lib/auth.ts::requireAuth');
    const id2 = generateNodeId('module', 'src/lib/auth.ts::requireAuth');
    expect(id1).not.toBe(id2);
  });

  it('produces different IDs for different qualified names', () => {
    const id1 = generateNodeId('function', 'src/lib/auth.ts::requireAuth');
    const id2 = generateNodeId('function', 'src/lib/auth.ts::logout');
    expect(id1).not.toBe(id2);
  });

  it('handles empty strings', () => {
    const id = generateNodeId('', '');
    expect(id).toHaveLength(16);
    expect(id).toMatch(/^[0-9a-f]{16}$/);
  });

  it('handles special characters in qualified names', () => {
    const id = generateNodeId('function', 'src/path with spaces/file.ts::fn<T>');
    expect(id).toHaveLength(16);
    expect(id).toMatch(/^[0-9a-f]{16}$/);
  });
});
