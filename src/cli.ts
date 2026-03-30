import { Command } from 'commander';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { initCommand } from './commands/init.js';
import { buildAction } from './commands/build.js';
import { statsAction } from './commands/stats.js';
import { doctorAction } from './commands/doctor.js';
import { findAction } from './commands/find.js';
import { depsAction } from './commands/deps.js';
import { dependentsAction } from './commands/dependents.js';
import { impactAction } from './commands/impact.js';
import { hubsAction } from './commands/hubs.js';
import { gapsAction } from './commands/gaps.js';
import { boundariesAction } from './commands/boundaries.js';
import { cyclesAction } from './commands/cycles.js';
import { layersAction } from './commands/layers.js';
import { coverageAction } from './commands/coverage.js';
import { recentAction } from './commands/recent.js';
import { hotspotsAction } from './commands/hotspots.js';
import { staleAction } from './commands/stale.js';
import { queryAction } from './commands/query.js';
import { checkAction } from './commands/check.js';
import { learnAction } from './commands/learn.js';
import { generateRulesAction } from './commands/generate-rules.js';
import { collectAction } from './commands/collect.js';
import { insightsAction } from './commands/insights.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function getVersion(): string {
  try {
    const pkgPath = join(__dirname, '..', 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
    return pkg.version;
  } catch {
    return '0.0.0';
  }
}

const program = new Command();

program
  .name('kodegraf')
  .description('A living knowledge graph from your codebase')
  .version(getVersion());

// Config commands
program
  .command('init')
  .description('Initialize Kodegraf configuration for this project')
  .option('--force', 'Overwrite existing configuration')
  .action(async (opts: { force?: boolean }) => {
    const projectRoot = resolve(process.cwd());
    try {
      const result = await initCommand(projectRoot, { force: opts.force });
      if (result.alreadyExisted && !opts.force) {
        console.log(`Configuration already exists at ${result.configPath}`);
        console.log('Use --force to overwrite.');
        return;
      }
      console.log(`Kodegraf initialized at ${result.configPath}`);
      if (result.detected.languages.length > 0) {
        console.log(`Detected languages: ${result.detected.languages.join(', ')}`);
      }
      const fw = result.detected.frameworks;
      if (fw.router) console.log(`Detected framework: ${fw.router}`);
      if (fw.orm) console.log(`Detected ORM: ${fw.orm}`);
      if (fw.testing) console.log(`Detected test framework: ${fw.testing}`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`Error: ${message}`);
      process.exitCode = 1;
    }
  });

program
  .command('build')
  .description('Build the knowledge graph from source code')
  .action(async () => {
    await buildAction();
  });

program
  .command('sync')
  .description('Incrementally update the knowledge graph')
  .action(() => {
    console.log('kodegraf sync — not yet implemented');
  });

program
  .command('stats')
  .description('Show knowledge graph health overview')
  .option('--json', 'Output as JSON')
  .action(async (opts: { json?: boolean }) => {
    await statsAction(opts);
  });

program
  .command('doctor')
  .description('Verify Kodegraf setup and health')
  .action(async () => {
    await doctorAction();
  });

// Query commands
program
  .command('query <text>')
  .description('Search the knowledge graph with natural language')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(async (text: string, opts: { json?: boolean; quiet?: boolean }) => {
    await queryAction(text, opts);
  });

program
  .command('find <name>')
  .description('Search for symbols by name')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(async (name: string, opts: { json?: boolean; quiet?: boolean }) => {
    await findAction(name, opts);
  });

program
  .command('deps <target>')
  .description('Show what a file or symbol depends on')
  .option('--tree', 'Show as dependency tree')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(async (target: string, opts: { tree?: boolean; json?: boolean; quiet?: boolean }) => {
    await depsAction(target, opts);
  });

program
  .command('dependents <target>')
  .description('Show what depends on a file or symbol')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(async (target: string, opts: { json?: boolean; quiet?: boolean }) => {
    await dependentsAction(target, opts);
  });

program
  .command('impact <target>')
  .description('Transitive impact analysis for a file or symbol')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .option('--depth <n>', 'Maximum traversal depth', '10')
  .action(async (target: string, opts: { json?: boolean; quiet?: boolean; depth?: string }) => {
    await impactAction(target, { ...opts, depth: opts.depth ? parseInt(opts.depth, 10) : undefined });
  });

program
  .command('boundaries')
  .description('Module boundary violation report')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(async (opts: { json?: boolean; quiet?: boolean }) => {
    await boundariesAction(opts);
  });

program
  .command('hubs')
  .description('Files with most dependents')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .option('--limit <n>', 'Number of results to show', '10')
  .action(async (opts: { json?: boolean; quiet?: boolean; limit?: string }) => {
    await hubsAction({ ...opts, limit: opts.limit ? parseInt(opts.limit, 10) : undefined });
  });

program
  .command('cycles')
  .description('Circular dependency detection')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(async (opts: { json?: boolean; quiet?: boolean }) => {
    await cyclesAction(opts);
  });

program
  .command('layers')
  .description('Layer diagram (frontend → backend → db)')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(async (opts: { json?: boolean; quiet?: boolean }) => {
    await layersAction(opts);
  });

program
  .command('gaps')
  .description('Files with no test coverage')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(async (opts: { json?: boolean; quiet?: boolean }) => {
    await gapsAction(opts);
  });

program
  .command('coverage [feature]')
  .description('Coverage for a feature or the whole project')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(async (feature: string | undefined, opts: { json?: boolean; quiet?: boolean }) => {
    await coverageAction(feature, opts);
  });

program
  .command('recent')
  .description('What changed recently')
  .option('--since <timeframe>', 'Time range (e.g., "2 weeks ago")')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(async (opts: { since?: string; json?: boolean; quiet?: boolean }) => {
    await recentAction(opts);
  });

program
  .command('hotspots')
  .description('Most frequently changed files')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .option('--limit <n>', 'Number of results to show', '10')
  .action(async (opts: { json?: boolean; quiet?: boolean; limit?: string }) => {
    await hotspotsAction({ ...opts, limit: opts.limit ? parseInt(opts.limit, 10) : undefined });
  });

program
  .command('stale')
  .description('Files not touched in 3+ months')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(async (opts: { json?: boolean; quiet?: boolean }) => {
    await staleAction(opts);
  });

// Validation commands
program
  .command('check [file]')
  .description('Validate code against the knowledge graph')
  .option('--diff <range>', 'Validate only changed lines in git diff range')
  .option('--ci', 'CI mode: GitHub Actions annotations, exit code 1 on errors')
  .option('--fix', 'Show fix suggestions for failures')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(async (file: string | undefined, opts: { diff?: string; ci?: boolean; fix?: boolean; json?: boolean; quiet?: boolean }) => {
    await checkAction(file, opts);
  });

// Intelligence commands
program
  .command('learn [values...]')
  .description('Record a correction: kodegraf learn <hallucinated> <correct>')
  .option('--list', 'Show all stored corrections')
  .option('--clear', 'Remove all stored corrections')
  .option('--expire', 'Remove corrections older than 30 days')
  .action(async (values: string[], opts: { list?: boolean; clear?: boolean; expire?: boolean }) => {
    await learnAction(values, opts);
  });

program
  .command('collect')
  .description('Collect CI and PR signals from GitHub')
  .option('--pr <number>', 'Fetch data for a specific PR')
  .option('--recent [count]', 'Fetch recent PRs', '5')
  .option('--session <id>', 'Link to a specific session')
  .option('--sessions', 'Collect Claude Code session metadata from JSONL files')
  .option('--json', 'Output as JSON')
  .action(async (opts: { pr?: string; recent?: string; session?: string; sessions?: boolean; json?: boolean }) => {
    await collectAction(opts);
  });

program
  .command('generate-rules')
  .description('Generate/update CLAUDE.md with codebase intelligence')
  .action(async () => {
    await generateRulesAction();
  });

program
  .command('insights')
  .description('Show quality trends, failure patterns, and active rules')
  .option('--json', 'Output as JSON')
  .option('--sessions', 'Show detailed session list')
  .option('--rules', 'Show detailed rule list')
  .action(async (opts: { json?: boolean; sessions?: boolean; rules?: boolean }) => {
    await insightsAction(opts);
  });

// Export commands
program
  .command('export')
  .description('Export the knowledge graph')
  .option('--obsidian [dir]', 'Export as Obsidian vault')
  .option('--json', 'Export full graph as JSON')
  .option('--mermaid', 'Export architecture as Mermaid diagram')
  .option('--csv', 'Export nodes and edges as CSV')
  .option('--claude-md', 'Generate minimal CLAUDE.md pointer file')
  .option('--agents-md', 'Generate minimal AGENTS.md pointer file')
  .option('--output <path>', 'Output path')
  .action(() => {
    console.log('kodegraf export — not yet implemented');
  });

// Validate (LLM benchmarking)
program
  .command('validate')
  .description('Benchmark LLM accuracy against the knowledge graph')
  .option('--provider <name>', 'LLM provider (anthropic, openai)')
  .option('--model <name>', 'Model name')
  .option('--compare', 'Compare across models')
  .option('--json', 'Output as JSON')
  .action(() => {
    console.log('kodegraf validate — not yet implemented');
  });

program.parse();
