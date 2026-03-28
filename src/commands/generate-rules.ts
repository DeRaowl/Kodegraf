/**
 * generate-rules command — generates/updates CLAUDE.md with codebase intelligence.
 */

import { resolve, join } from 'node:path';
import { existsSync } from 'node:fs';
import { Graph } from '../core/graph.js';
import { generateRules, updateClaudemd } from '../intelligence/rules-generator.js';

/**
 * CLI action handler for `kodegraf generate-rules`.
 */
export async function generateRulesAction(): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const dbPath = join(projectRoot, '.kodegraf', 'graph.db');

  if (!existsSync(dbPath)) {
    console.error('Error: No graph database found. Run `kodegraf build` first.');
    process.exitCode = 1;
    return;
  }

  const graph = new Graph(dbPath);

  try {
    const content = generateRules(projectRoot, graph);
    updateClaudemd(projectRoot, content);

    const lineCount = content.split('\n').length;
    console.log(`CLAUDE.md updated with ${lineCount} lines of Kodegraf intelligence.`);
    console.log('Sections: Common Mistakes, Coding Conventions, Architecture');
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}`);
    process.exitCode = 1;
  } finally {
    graph.close();
  }
}
