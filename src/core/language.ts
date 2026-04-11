import { extname } from 'node:path';

// ── Supported Languages ──────────────────────────────────────────────

export type SupportedLanguage =
  | 'typescript'
  | 'javascript'
  | 'python'
  | 'prisma';

// ── Extension → Language Mapping ─────────────────────────────────────

const EXTENSION_MAP: Record<string, SupportedLanguage> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.prisma': 'prisma',
};

/**
 * Detect language from a file path based on its extension.
 * Returns null for unsupported/unknown extensions.
 */
export function detectLanguage(filePath: string): SupportedLanguage | null {
  const ext = extname(filePath).toLowerCase();
  return EXTENSION_MAP[ext] ?? null;
}

/**
 * Check whether a given language string is a supported language.
 */
export function isSupportedLanguage(lang: string): lang is SupportedLanguage {
  return ['typescript', 'javascript', 'python', 'prisma'].includes(lang);
}

/**
 * Return all known file extensions for a given language.
 */
export function extensionsForLanguage(lang: SupportedLanguage): string[] {
  return Object.entries(EXTENSION_MAP)
    .filter(([, l]) => l === lang)
    .map(([ext]) => ext);
}

/**
 * Return all known extension → language mappings.
 */
export function getAllExtensionMappings(): Readonly<Record<string, SupportedLanguage>> {
  return EXTENSION_MAP;
}
