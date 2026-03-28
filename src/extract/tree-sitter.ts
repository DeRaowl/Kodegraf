/**
 * Tree-sitter integration — loads WASM runtime and grammars, parses source files.
 */

import { createRequire } from 'node:module';
import { extname } from 'node:path';
import { Parser, Language, type Tree } from 'web-tree-sitter';

export type { Tree } from 'web-tree-sitter';
export type { Node as SyntaxNode } from 'web-tree-sitter';

// ── Grammar name mapping ────────────────────────────────────────────────

/** Map from language identifier to the WASM grammar file name (without extension). */
const GRAMMAR_MAP: Record<string, string> = {
  typescript: 'tree-sitter-typescript',
  tsx: 'tree-sitter-tsx',
  javascript: 'tree-sitter-javascript',
  python: 'tree-sitter-python',
};

/**
 * Resolve the correct tree-sitter grammar name for a given language and file path.
 *
 * The language module maps both `.ts` and `.tsx` to `"typescript"`, but tree-sitter
 * needs the separate `tree-sitter-tsx` grammar for TSX files.
 */
export function getGrammarName(language: string, filePath: string): string {
  const ext = extname(filePath).toLowerCase();

  // TSX files need the tsx grammar even though language is "typescript"
  if (language === 'typescript' && (ext === '.tsx' || ext === '.jsx')) {
    return GRAMMAR_MAP['tsx'] ?? language;
  }

  // JSX files need the tsx grammar even though language is "javascript"
  if (language === 'javascript' && ext === '.jsx') {
    return GRAMMAR_MAP['tsx'] ?? language;
  }

  return GRAMMAR_MAP[language] ?? language;
}

// ── TreeSitterParser class ──────────────────────────────────────────────

export class TreeSitterParser {
  private parser: Parser | null = null;
  private languageCache = new Map<string, Language>();
  private initialized = false;
  private require = createRequire(import.meta.url);

  /**
   * Initialize the WASM runtime. Must be called once before any parsing.
   */
  async init(): Promise<void> {
    if (this.initialized) return;
    await Parser.init();
    this.parser = new Parser();
    this.initialized = true;
  }

  /**
   * Load a grammar WASM and return the Language object.
   * Caches loaded grammars by grammar name.
   * Returns null if the grammar cannot be found.
   */
  private async loadGrammar(grammarName: string): Promise<Language | null> {
    const cached = this.languageCache.get(grammarName);
    if (cached) return cached;

    try {
      const wasmPath = this.require.resolve(
        `tree-sitter-wasms/out/${grammarName}.wasm`,
      );
      const lang = await Language.load(wasmPath);
      this.languageCache.set(grammarName, lang);
      return lang;
    } catch {
      // Grammar not available — return null instead of throwing
      return null;
    }
  }

  /**
   * Parse a source string using the appropriate grammar for the given language
   * and file path. Returns null if the grammar is unavailable or init() has not
   * been called.
   */
  async parse(source: string, language: string, filePath: string = ''): Promise<Tree | null> {
    if (!this.parser) return null;

    const grammarName = getGrammarName(language, filePath);
    const lang = await this.loadGrammar(grammarName);
    if (!lang) return null;

    this.parser.setLanguage(lang);
    return this.parser.parse(source);
  }

  /**
   * Clean up parser resources.
   */
  dispose(): void {
    if (this.parser) {
      this.parser.delete();
      this.parser = null;
    }
    this.languageCache.clear();
    this.initialized = false;
  }
}
