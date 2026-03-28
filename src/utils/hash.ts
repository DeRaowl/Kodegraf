import { createHash } from 'node:crypto';

/**
 * Generate a deterministic node ID from type and qualified name.
 * Uses sha256(type + ":" + qualified_name) truncated to 16 hex chars.
 */
export function generateNodeId(type: string, qualifiedName: string): string {
  const input = `${type}:${qualifiedName}`;
  const hash = createHash('sha256').update(input).digest('hex');
  return hash.slice(0, 16);
}
