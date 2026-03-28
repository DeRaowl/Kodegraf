/**
 * Pattern definitions for natural language query classification.
 * Each pattern maps a regex to an intent and optionally extracts a subject.
 */

export type QueryIntent =
  | 'dependents'
  | 'deps'
  | 'enum_values'
  | 'routes'
  | 'recent'
  | 'gaps'
  | 'cycles'
  | 'search';

export interface QueryPattern {
  /** Human-readable label for the pattern. */
  label: string;
  /** The intent this pattern maps to. */
  intent: QueryIntent;
  /**
   * Regex to match against the lowercased input.
   * If it contains a named capture group `subject`, that becomes the extracted subject.
   */
  regex: RegExp;
  /** Whether this pattern requires a subject to be useful. */
  requiresSubject: boolean;
}

/**
 * Ordered list of classification patterns. First match wins.
 * More specific patterns come before more general ones.
 */
export const QUERY_PATTERNS: QueryPattern[] = [
  // ── Dependents (who uses X) ──────────────────────────────────────
  {
    label: 'depends on X',
    intent: 'dependents',
    regex: /(?:what|who)\s+(?:depends|relies)\s+on\s+(?<subject>.+)/,
    requiresSubject: true,
  },
  {
    label: 'what uses X',
    intent: 'dependents',
    regex: /(?:what|who)\s+(?:uses|imports|requires|consumes)\s+(?<subject>.+)/,
    requiresSubject: true,
  },
  {
    label: 'dependents of X',
    intent: 'dependents',
    regex: /dependents?\s+(?:of|for)\s+(?<subject>.+)/,
    requiresSubject: true,
  },
  {
    label: 'imports X',
    intent: 'dependents',
    regex: /(?:who|what)\s+imports\s+(?<subject>.+)/,
    requiresSubject: true,
  },

  // ── Dependencies (what does X use) ───────────────────────────────
  {
    label: 'what does X use',
    intent: 'deps',
    regex: /what\s+does\s+(?<subject>.+?)\s+(?:use|import|depend\s+on|require)/,
    requiresSubject: true,
  },
  {
    label: 'X depends on',
    intent: 'deps',
    regex: /(?<subject>.+?)\s+depends\s+on/,
    requiresSubject: true,
  },
  {
    label: 'dependencies of X',
    intent: 'deps',
    regex: /dependencies\s+(?:of|for)\s+(?<subject>.+)/,
    requiresSubject: true,
  },
  {
    label: 'imports of X',
    intent: 'deps',
    regex: /imports\s+(?:of|for|in)\s+(?<subject>.+)/,
    requiresSubject: true,
  },
  {
    label: 'deps of X',
    intent: 'deps',
    regex: /deps\s+(?:of|for)\s+(?<subject>.+)/,
    requiresSubject: true,
  },

  // ── Enum values ──────────────────────────────────────────────────
  {
    label: 'valid values for X',
    intent: 'enum_values',
    regex: /(?:valid|possible|allowed)\s+values?\s+(?:for|of|in)\s+(?<subject>.+)/,
    requiresSubject: true,
  },
  {
    label: 'enum values of X',
    intent: 'enum_values',
    regex: /enum\s+(?:values?|members?)\s+(?:of|for|in)\s+(?<subject>.+)/,
    requiresSubject: true,
  },
  {
    label: 'values of X',
    intent: 'enum_values',
    regex: /values?\s+(?:of|for|in)\s+(?<subject>.+)/,
    requiresSubject: true,
  },

  // ── Routes ───────────────────────────────────────────────────────
  {
    label: 'endpoints for X',
    intent: 'routes',
    regex: /(?:endpoints?|routes?|api)\s+(?:for|in|of)\s+(?<subject>.+)/,
    requiresSubject: true,
  },
  {
    label: 'API for X',
    intent: 'routes',
    regex: /api\s+(?:for|of|in)\s+(?<subject>.+)/,
    requiresSubject: true,
  },

  // ── Recent ───────────────────────────────────────────────────────
  {
    label: 'what changed',
    intent: 'recent',
    regex: /(?:what\s+)?(?:changed|modified|updated)\s*(?:recently)?/,
    requiresSubject: false,
  },
  {
    label: 'recently modified',
    intent: 'recent',
    regex: /recent(?:ly)?\s*(?:modified|changed|updated|files?)?/,
    requiresSubject: false,
  },

  // ── Gaps ─────────────────────────────────────────────────────────
  {
    label: 'no tests',
    intent: 'gaps',
    regex: /(?:no|without|missing|lacking)\s+tests?/,
    requiresSubject: false,
  },
  {
    label: 'untested',
    intent: 'gaps',
    regex: /untested\s*(?:files?|modules?)?/,
    requiresSubject: false,
  },
  {
    label: 'coverage gaps',
    intent: 'gaps',
    regex: /(?:coverage|test(?:ing)?)\s+gaps?/,
    requiresSubject: false,
  },

  // ── Cycles ───────────────────────────────────────────────────────
  {
    label: 'circular dependencies',
    intent: 'cycles',
    regex: /circular\s*(?:deps|dependencies|imports?)?/,
    requiresSubject: false,
  },
  {
    label: 'cycles',
    intent: 'cycles',
    regex: /(?:dependency\s+)?cycles?/,
    requiresSubject: false,
  },
];
