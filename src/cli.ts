import { Command } from 'commander';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { initCommand } from './commands/init.js';
import { buildAction } from './commands/build.js';
import { statsAction } from './commands/stats.js';
import { doctorAction } from './commands/doctor.js';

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
  .action(() => {
    console.log('kodegraf query — not yet implemented');
  });

program
  .command('find <name>')
  .description('Exact symbol lookup')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(() => {
    console.log('kodegraf find — not yet implemented');
  });

program
  .command('deps <target>')
  .description('Show what a file or symbol depends on')
  .option('--tree', 'Show as dependency tree')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(() => {
    console.log('kodegraf deps — not yet implemented');
  });

program
  .command('dependents <target>')
  .description('Show what depends on a file or symbol')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(() => {
    console.log('kodegraf dependents — not yet implemented');
  });

program
  .command('impact <target>')
  .description('Transitive impact analysis for a file or symbol')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(() => {
    console.log('kodegraf impact — not yet implemented');
  });

program
  .command('boundaries')
  .description('Module boundary violation report')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(() => {
    console.log('kodegraf boundaries — not yet implemented');
  });

program
  .command('hubs')
  .description('Files with most dependents')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(() => {
    console.log('kodegraf hubs — not yet implemented');
  });

program
  .command('cycles')
  .description('Circular dependency detection')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(() => {
    console.log('kodegraf cycles — not yet implemented');
  });

program
  .command('layers')
  .description('Layer diagram (frontend → backend → db)')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(() => {
    console.log('kodegraf layers — not yet implemented');
  });

program
  .command('gaps')
  .description('Files with no test coverage')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(() => {
    console.log('kodegraf gaps — not yet implemented');
  });

program
  .command('coverage [feature]')
  .description('Coverage for a feature or the whole project')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(() => {
    console.log('kodegraf coverage — not yet implemented');
  });

program
  .command('recent')
  .description('What changed recently')
  .option('--since <timeframe>', 'Time range (e.g., "2 weeks ago")')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(() => {
    console.log('kodegraf recent — not yet implemented');
  });

program
  .command('hotspots')
  .description('Most frequently changed files')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(() => {
    console.log('kodegraf hotspots — not yet implemented');
  });

program
  .command('stale')
  .description('Files not touched in 3+ months')
  .option('--json', 'Output as JSON')
  .option('--quiet', 'Minimal output')
  .action(() => {
    console.log('kodegraf stale — not yet implemented');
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
  .action(() => {
    console.log('kodegraf check — not yet implemented');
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
