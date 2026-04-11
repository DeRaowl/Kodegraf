/**
 * Doctor command — verify Kodegraf setup and health.
 */

import { resolve, join } from 'node:path';
import { existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { CONFIG_DIR, CONFIG_FILE, loadConfig } from '../core/config.js';
import { Graph } from '../core/graph.js';
import { TreeSitterParser, getGrammarName } from '../extract/tree-sitter.js';

export interface DoctorCheck {
  name: string;
  status: 'pass' | 'fail' | 'warn';
  message: string;
}

export async function runDoctorChecks(projectRoot: string): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];

  // 1. Config file exists
  const configPath = join(projectRoot, CONFIG_DIR, CONFIG_FILE);
  if (existsSync(configPath)) {
    checks.push({ name: 'Config file', status: 'pass', message: `Found at ${configPath}` });
  } else {
    checks.push({ name: 'Config file', status: 'fail', message: 'Not found. Run `kodegraf init` first.' });
  }

  // 2. Graph database exists and opens
  const dbPath = join(projectRoot, CONFIG_DIR, 'graph.db');
  if (existsSync(dbPath)) {
    try {
      const graph = new Graph(dbPath);
      const stats = graph.getStats();
      graph.close();
      checks.push({
        name: 'Graph database',
        status: 'pass',
        message: `OK (${stats.totalNodes} nodes, ${stats.totalEdges} edges)`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      checks.push({ name: 'Graph database', status: 'fail', message: `Failed to open: ${msg}` });
    }
  } else {
    checks.push({ name: 'Graph database', status: 'warn', message: 'Not found. Run `kodegraf build` to create it.' });
  }

  // 3. Grammar WASMs loadable for detected languages
  let languages: string[] = ['typescript', 'javascript'];
  try {
    const config = loadConfig(projectRoot);
    languages = config.scan.languages;
  } catch {
    // Use defaults
  }

  const parser = new TreeSitterParser();
  try {
    await parser.init();
    for (const lang of languages) {
      const grammarName = getGrammarName(lang, `.${lang === 'typescript' ? 'ts' : lang === 'javascript' ? 'js' : lang === 'python' ? 'py' : lang}`);
      const tree = await parser.parse('', lang, `test.${lang === 'typescript' ? 'ts' : lang === 'javascript' ? 'js' : lang === 'python' ? 'py' : lang}`);
      if (tree !== null) {
        checks.push({ name: `Grammar: ${lang}`, status: 'pass', message: `WASM loaded (${grammarName})` });
      } else {
        checks.push({ name: `Grammar: ${lang}`, status: 'fail', message: `Failed to load grammar for ${lang}` });
      }
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    checks.push({ name: 'Tree-sitter', status: 'fail', message: `Init failed: ${msg}` });
  } finally {
    parser.dispose();
  }

  // 4. Git available
  try {
    const version = execSync('git --version', { stdio: 'pipe', encoding: 'utf-8' }).trim();
    checks.push({ name: 'Git', status: 'pass', message: version });
  } catch {
    checks.push({ name: 'Git', status: 'warn', message: 'Git not found. Git integration will be disabled.' });
  }

  return checks;
}

/**
 * CLI action handler for `kodegraf doctor`.
 */
export async function doctorAction(): Promise<void> {
  const projectRoot = resolve(process.cwd());

  console.log('Kodegraf Doctor');
  console.log('===============');
  console.log('');

  try {
    const checks = await runDoctorChecks(projectRoot);

    let hasFailures = false;
    for (const check of checks) {
      const icon = check.status === 'pass' ? 'PASS' : check.status === 'warn' ? 'WARN' : 'FAIL';
      const prefix = check.status === 'pass' ? '  [PASS]' : check.status === 'warn' ? '  [WARN]' : '  [FAIL]';
      console.log(`${prefix} ${check.name}: ${check.message}`);
      if (check.status === 'fail') hasFailures = true;
    }

    console.log('');
    if (hasFailures) {
      console.log('Some checks failed. Please address the issues above.');
      process.exitCode = 1;
    } else {
      console.log('All checks passed.');
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Doctor failed: ${message}`);
    process.exitCode = 1;
  }
}
