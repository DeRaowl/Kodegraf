import { existsSync, readFileSync, writeFileSync, mkdirSync, appendFileSync, statSync, chmodSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync } from 'node:fs';
import {
  getDefaultConfig,
  CONFIG_DIR,
  CONFIG_FILE,
  type KodegrafConfig,
  type FrameworkOverrides,
} from '../core/config.js';

// ── Language Detection ───────────────────────────────────────────────

const LANGUAGE_EXTENSIONS: Record<string, string> = {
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
 * Scan a project root to detect which languages are present.
 * Does a shallow recursive scan of common source directories.
 */
export function detectLanguages(projectRoot: string): string[] {
  const found = new Set<string>();
  const dirsToScan = ['src', 'app', 'lib', 'pages', 'routes', 'server', 'api', 'prisma'];
  const visited = new Set<string>();

  function scanDir(dir: string, depth: number): void {
    if (depth > 5 || visited.has(dir)) return;
    visited.add(dir);

    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry === 'node_modules' || entry === 'dist' || entry === '.next' || entry === 'coverage') {
        continue;
      }
      const fullPath = join(dir, entry);
      try {
        const stat = statSync(fullPath);
        if (stat.isDirectory()) {
          scanDir(fullPath, depth + 1);
        } else if (stat.isFile()) {
          const ext = extname(entry);
          const lang = LANGUAGE_EXTENSIONS[ext];
          if (lang) {
            found.add(lang);
          }
        }
      } catch {
        // skip inaccessible files
      }
    }
  }

  // Scan root-level files too
  try {
    const rootEntries = readdirSync(projectRoot);
    for (const entry of rootEntries) {
      const ext = extname(entry);
      const lang = LANGUAGE_EXTENSIONS[ext];
      if (lang) {
        found.add(lang);
      }
    }
  } catch {
    // skip
  }

  // Scan known source directories
  for (const dir of dirsToScan) {
    const fullDir = join(projectRoot, dir);
    if (existsSync(fullDir)) {
      scanDir(fullDir, 0);
    }
  }

  return [...found].sort();
}

// ── Framework Detection (Tiered) ─────────────────────────────────────

interface FrameworkDetection {
  router?: string;
  orm?: string;
  testing?: string;
  ui?: string;
}

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function readPackageJson(projectRoot: string): PackageJson | null {
  const pkgPath = join(projectRoot, 'package.json');
  try {
    return JSON.parse(readFileSync(pkgPath, 'utf-8')) as PackageJson;
  } catch {
    return null;
  }
}

function hasDep(pkg: PackageJson, name: string): boolean {
  return !!(pkg.dependencies?.[name] || pkg.devDependencies?.[name]);
}

/**
 * Tiered framework detection strategy:
 * 1. Config files (highest confidence)
 * 2. package.json dependencies with exclusion rules
 * 3. Directory structure conventions
 *
 * Meta-frameworks checked before constituent libraries.
 */
export function detectFrameworks(projectRoot: string): FrameworkDetection {
  const result: FrameworkDetection = {};
  const pkg = readPackageJson(projectRoot);

  // ── Router / Framework Detection ──

  // Tier 1: Config files
  if (existsSync(join(projectRoot, 'next.config.js')) || existsSync(join(projectRoot, 'next.config.mjs')) || existsSync(join(projectRoot, 'next.config.ts'))) {
    result.router = 'nextjs';
  } else if (existsSync(join(projectRoot, 'nuxt.config.ts')) || existsSync(join(projectRoot, 'nuxt.config.js'))) {
    result.router = 'nuxt';
  } else if (existsSync(join(projectRoot, 'svelte.config.js')) || existsSync(join(projectRoot, 'svelte.config.ts'))) {
    result.router = 'sveltekit';
  } else if (existsSync(join(projectRoot, 'astro.config.mjs')) || existsSync(join(projectRoot, 'astro.config.ts'))) {
    result.router = 'astro';
  } else if (existsSync(join(projectRoot, 'angular.json'))) {
    result.router = 'angular';
  }

  // Tier 2: package.json (meta-frameworks first, then libraries)
  if (!result.router && pkg) {
    if (hasDep(pkg, '@remix-run/dev') || hasDep(pkg, '@remix-run/react')) {
      result.router = 'remix';
    } else if (hasDep(pkg, 'next')) {
      result.router = 'nextjs';
    } else if (hasDep(pkg, 'nuxt') || hasDep(pkg, 'nuxt3')) {
      result.router = 'nuxt';
    } else if (hasDep(pkg, '@sveltejs/kit')) {
      result.router = 'sveltekit';
    } else if (hasDep(pkg, 'astro')) {
      result.router = 'astro';
    } else if (hasDep(pkg, 'express')) {
      result.router = 'express';
    } else if (hasDep(pkg, 'fastify')) {
      result.router = 'fastify';
    } else if (hasDep(pkg, 'hono')) {
      result.router = 'hono';
    } else if (hasDep(pkg, 'koa')) {
      result.router = 'koa';
    }
  }

  // Tier 3: Directory structure
  if (!result.router) {
    if (existsSync(join(projectRoot, 'app', 'routes'))) {
      result.router = 'remix';
    } else if (existsSync(join(projectRoot, 'pages')) && existsSync(join(projectRoot, 'public'))) {
      result.router = 'nextjs';
    }
  }

  // ── UI Library Detection ──
  // Only detect if not implied by router (Next.js implies React, Nuxt implies Vue, etc.)
  if (pkg) {
    if (result.router === 'nextjs' || result.router === 'remix') {
      result.ui = 'react';
    } else if (result.router === 'nuxt') {
      result.ui = 'vue';
    } else if (result.router === 'sveltekit') {
      result.ui = 'svelte';
    } else if (result.router === 'angular') {
      result.ui = 'angular';
    } else if (hasDep(pkg, 'react')) {
      result.ui = 'react';
    } else if (hasDep(pkg, 'vue')) {
      result.ui = 'vue';
    } else if (hasDep(pkg, 'svelte')) {
      result.ui = 'svelte';
    } else if (hasDep(pkg, 'solid-js')) {
      result.ui = 'solid';
    }
  }

  // ── ORM Detection ──
  if (
    existsSync(join(projectRoot, 'prisma', 'schema.prisma')) ||
    existsSync(join(projectRoot, 'schema.prisma'))
  ) {
    result.orm = 'prisma';
  } else if (
    existsSync(join(projectRoot, 'drizzle.config.ts')) ||
    existsSync(join(projectRoot, 'drizzle.config.js'))
  ) {
    result.orm = 'drizzle';
  } else if (pkg) {
    if (hasDep(pkg, 'prisma') || hasDep(pkg, '@prisma/client')) {
      result.orm = 'prisma';
    } else if (hasDep(pkg, 'drizzle-orm')) {
      result.orm = 'drizzle';
    } else if (hasDep(pkg, 'typeorm')) {
      result.orm = 'typeorm';
    } else if (hasDep(pkg, 'sequelize')) {
      result.orm = 'sequelize';
    } else if (hasDep(pkg, 'knex')) {
      result.orm = 'knex';
    }
  }

  // ── Test Framework Detection ──
  if (
    existsSync(join(projectRoot, 'vitest.config.ts')) ||
    existsSync(join(projectRoot, 'vitest.config.js')) ||
    existsSync(join(projectRoot, 'vitest.config.mts'))
  ) {
    result.testing = 'vitest';
  } else if (
    existsSync(join(projectRoot, 'jest.config.ts')) ||
    existsSync(join(projectRoot, 'jest.config.js')) ||
    existsSync(join(projectRoot, 'jest.config.mjs'))
  ) {
    result.testing = 'jest';
  } else if (existsSync(join(projectRoot, 'pytest.ini')) || existsSync(join(projectRoot, 'pyproject.toml'))) {
    result.testing = 'pytest';
  } else if (pkg) {
    if (hasDep(pkg, 'vitest')) {
      result.testing = 'vitest';
    } else if (hasDep(pkg, 'jest')) {
      result.testing = 'jest';
    } else if (hasDep(pkg, 'mocha')) {
      result.testing = 'mocha';
    }
  }

  return result;
}

// ── Scan Pattern Generation ──────────────────────────────────────────

function generateScanPatterns(
  projectRoot: string,
  languages: string[],
): { include: string[]; exclude: string[] } {
  const include: string[] = [];
  const exclude = [
    'node_modules',
    'dist',
    '.next',
    '.nuxt',
    'coverage',
    '*.test.*',
    '*.spec.*',
    '__tests__',
    '__mocks__',
  ];

  // Add source dirs that exist
  const srcDirs = ['src', 'app', 'lib', 'pages', 'routes', 'server', 'api'];
  for (const dir of srcDirs) {
    if (existsSync(join(projectRoot, dir))) {
      include.push(`${dir}/**`);
    }
  }

  // Always include package.json if it exists
  if (existsSync(join(projectRoot, 'package.json'))) {
    include.push('package.json');
  }

  // Add prisma dir if prisma is a detected language
  if (languages.includes('prisma') && existsSync(join(projectRoot, 'prisma'))) {
    include.push('prisma/**');
  }

  // Fallback: if no source dirs found, include everything
  if (include.length <= 1) {
    include.unshift('**/*');
  }

  return { include, exclude };
}

// ── Gitignore Helpers ────────────────────────────────────────────────

function addToGitignore(projectRoot: string, entry: string): void {
  const gitignorePath = join(projectRoot, '.gitignore');

  if (existsSync(gitignorePath)) {
    const content = readFileSync(gitignorePath, 'utf-8');
    // Check if entry is already present (as a line on its own)
    const lines = content.split('\n').map((l) => l.trim());
    if (lines.includes(entry)) {
      return; // Already there
    }
    // Append with a newline separator if needed
    const separator = content.endsWith('\n') ? '' : '\n';
    appendFileSync(gitignorePath, `${separator}${entry}\n`);
  } else {
    writeFileSync(gitignorePath, `${entry}\n`);
  }
}

// ── Claude Settings Helper ──────────────────────────────────────────

/**
 * Write .claude/settings.json with PostToolUse and SessionStart hook configuration.
 * Only writes if the file doesn't already exist.
 * Returns true if written, false if skipped.
 */
export function writeClaudeSettings(projectRoot: string): boolean {
  const claudeDir = join(projectRoot, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');

  if (existsSync(settingsPath)) {
    console.log(
      '.claude/settings.json already exists. To add Kodegraf hooks, add this manually:\n' +
      '  See Kodegraf docs for PostToolUse + SessionStart hook config.',
    );
    return false;
  }

  // Resolve Kodegraf's install location (where the dist/ folder is)
  // import.meta.url points to dist/cli.js (bundled by tsup), so go up once to get Kodegraf root
  const kodegrafRoot = join(fileURLToPath(import.meta.url), '..', '..');
  const hookCheckCommand = `node ${join(kodegrafRoot, 'dist', 'hook-check.js')}`;
  const hookSessionCommand = `node ${join(kodegrafRoot, 'dist', 'hook-session.js')}`;
  const settings = {
    hooks: {
      PostToolUse: [
        {
          matcher: 'Write|Edit',
          hooks: [
            {
              type: 'command',
              command: hookCheckCommand,
              timeout: 10,
            },
          ],
        },
      ],
      SessionStart: [
        {
          hooks: [
            {
              type: 'command',
              command: hookSessionCommand,
              timeout: 30,
            },
          ],
        },
      ],
    },
  };

  mkdirSync(claudeDir, { recursive: true });
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
  return true;
}

/**
 * Set up a git post-commit hook that runs kodegraf session sync.
 * Only creates the hook if .git/hooks exists and the hook file doesn't already exist.
 */
export function writeGitPostCommitHook(projectRoot: string): boolean {
  const hooksDir = join(projectRoot, '.git', 'hooks');
  const hookPath = join(hooksDir, 'post-commit');

  // Only if this is a git repo
  if (!existsSync(join(projectRoot, '.git'))) {
    return false;
  }

  // Don't overwrite existing hook
  if (existsSync(hookPath)) {
    return false;
  }

  // Ensure hooks directory exists
  mkdirSync(hooksDir, { recursive: true });

  const kodegrafRoot2 = join(fileURLToPath(import.meta.url), '..', '..');
  const hookSessionCommand = `node ${join(kodegrafRoot2, 'dist', 'hook-session.js')}`;
  const hookContent = `#!/bin/sh
# Kodegraf post-commit hook — sync graph after commit
${hookSessionCommand} 2>/dev/null || true
`;

  writeFileSync(hookPath, hookContent);

  // Make executable
  chmodSync(hookPath, 0o755);

  return true;
}

// ── Init Command Handler ─────────────────────────────────────────────

export interface InitResult {
  configPath: string;
  config: KodegrafConfig;
  detected: {
    languages: string[];
    frameworks: FrameworkDetection;
  };
  alreadyExisted: boolean;
}

export async function initCommand(projectRoot: string, options?: { force?: boolean }): Promise<InitResult> {
  const configDir = join(projectRoot, CONFIG_DIR);
  const configPath = join(configDir, CONFIG_FILE);
  const alreadyExisted = existsSync(configPath);

  if (alreadyExisted && !options?.force) {
    const existing = JSON.parse(readFileSync(configPath, 'utf-8')) as KodegrafConfig;
    return {
      configPath,
      config: existing,
      detected: {
        languages: existing.scan?.languages ?? [],
        frameworks: existing.frameworks?.overrides ?? {},
      },
      alreadyExisted: true,
    };
  }

  // Detect project properties
  const languages = detectLanguages(projectRoot);
  const frameworks = detectFrameworks(projectRoot);
  const scanPatterns = generateScanPatterns(projectRoot, languages);

  // Build config
  const config = getDefaultConfig();

  // Project name from package.json or directory name
  const pkg = readPackageJson(projectRoot);
  config.project.name = pkg?.dependencies
    ? (JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf-8')).name as string) || basename(projectRoot)
    : basename(projectRoot);

  config.scan.include = scanPatterns.include;
  config.scan.exclude = scanPatterns.exclude;
  config.scan.languages = languages.length > 0 ? languages : ['typescript', 'javascript'];

  // Apply framework detection
  const overrides: FrameworkOverrides = {};
  if (frameworks.router) overrides.router = frameworks.router;
  if (frameworks.orm) overrides.orm = frameworks.orm;
  if (frameworks.testing) overrides.testing = frameworks.testing;
  if (frameworks.ui) overrides.ui = frameworks.ui;
  config.frameworks.overrides = overrides;

  // Add prisma scan patterns if prisma ORM detected
  if (frameworks.orm === 'prisma') {
    if (!config.scan.include.includes('prisma/**')) {
      config.scan.include.push('prisma/**');
    }
    if (!config.scan.languages.includes('prisma')) {
      config.scan.languages.push('prisma');
    }
  }

  // Write config
  mkdirSync(configDir, { recursive: true });
  writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');

  // Add graph.db to .gitignore
  addToGitignore(projectRoot, '.kodegraf/graph.db');

  // Write .claude/settings.json with hook configuration
  writeClaudeSettings(projectRoot);

  // Set up git post-commit hook
  writeGitPostCommitHook(projectRoot);

  return {
    configPath,
    config,
    detected: { languages, frameworks },
    alreadyExisted: false,
  };
}
