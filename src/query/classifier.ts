/**
 * Query classifier — tokenizes natural language input,
 * matches against patterns, extracts subject, returns intent.
 */

import { QUERY_PATTERNS, type QueryIntent } from './patterns.js';

export interface ClassificationResult {
  /** The classified intent. */
  intent: QueryIntent;
  /** The extracted subject (e.g., "auth" from "what depends on auth"), or null. */
  subject: string | null;
  /** The original input text. */
  originalInput: string;
}

/**
 * Classify a natural language query into an intent + subject.
 *
 * Process:
 * 1. Normalize: lowercase, trim
 * 2. Match against patterns in priority order (first match wins)
 * 3. Extract subject from named capture group if present
 * 4. Fall back to 'search' intent with the entire input as subject
 */
export function classifyQuery(input: string): ClassificationResult {
  const normalized = input.toLowerCase().trim();

  for (const pattern of QUERY_PATTERNS) {
    const match = normalized.match(pattern.regex);
    if (match) {
      const subject = match.groups?.subject?.trim() || null;

      // If pattern requires a subject but we didn't extract one, skip it
      if (pattern.requiresSubject && !subject) {
        continue;
      }

      return {
        intent: pattern.intent,
        subject,
        originalInput: input,
      };
    }
  }

  // Default: treat the entire input as a search query
  return {
    intent: 'search',
    subject: normalized || null,
    originalInput: input,
  };
}
