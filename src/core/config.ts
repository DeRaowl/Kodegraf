import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// ── Config Schema Types ──────────────────────────────────────────────

export interface ProjectConfig {
  name: string;
  root: string;
  description: string;
}

export interface ScanConfig {
  include: string[];
  exclude: string[];
  languages: string[];
  max_file_size_kb: number;
  follow_symlinks: boolean;
}

export interface FrameworkOverrides {
  router?: string;
  orm?: string;
  testing?: string;
  ui?: string;
}

export interface FrameworksConfig {
  detect: boolean;
  overrides: FrameworkOverrides;
}

export interface FeaturesConfig {
  detection: string;
  manual_overrides: Record<string, string[]>;
}

export interface LayersConfig {
  frontend: string[];
  backend: string[];
  shared: string[];
  test: string[];
  config: string[];
}

export interface TestMappingPattern {
  source: string;
  test: string;
}

export interface TestMappingConfig {
  convention: string;
  patterns: TestMappingPattern[];
}

export interface BoundaryAllowedImport {
  from: string;
  to: string;
  reason: string;
}

export interface BoundariesConfig {
  enforce: boolean;
  allowed_cross_imports: BoundaryAllowedImport[];
}

export type Severity = 'error' | 'warning' | 'info';

export interface CheckSeverityConfig {
  'import-exists': Severity;
  'export-exists': Severity;
  'model-name': Severity;
  'enum-value': Severity;
  'fn-signature': Severity;
  'fn-exists': Severity;
  'type-field': Severity;
  'boundary': Severity;
  'test-exists': Severity;
  'env-var-defined': Severity;
  'deprecated': Severity;
}

export interface CheckConfig {
  severity: CheckSeverityConfig;
  ignore: string[];
}

export interface VaultConfig {
  output_dir: string;
  include_mermaid: boolean;
  include_hallucinations: boolean;
  slug_style: string;
}

export interface GitConfig {
  use_blame: boolean;
  recent_window_days: number;
  stale_threshold_days: number;
}

export interface CrossLanguageEdge {
  name: string;
  source_pattern: string;
  target_resolver: string;
  edge_type: string;
}

export interface KodegrafConfig {
  $schema?: string;
  version: string;
  project: ProjectConfig;
  scan: ScanConfig;
  frameworks: FrameworksConfig;
  features: FeaturesConfig;
  layers: LayersConfig;
  test_mapping: TestMappingConfig;
  boundaries: BoundariesConfig;
  check: CheckConfig;
  vault: VaultConfig;
  git: GitConfig;
  cross_language_edges: CrossLanguageEdge[];
  plugins: string[];
}

// ── Defaults ─────────────────────────────────────────────────────────

const VALID_SEVERITIES = new Set<string>(['error', 'warning', 'info']);

const VALID_LANGUAGES = new Set<string>([
  'typescript', 'javascript', 'python', 'prisma',
  'go', 'rust', 'java', 'ruby', 'csharp', 'php', 'kotlin', 'swift',
]);

export function getDefaultConfig(): KodegrafConfig {
  return {
    version: '1.0',
    project: {
      name: '',
      root: '.',
      description: '',
    },
    scan: {
      include: ['src/**', 'app/**', 'lib/**', 'package.json'],
      exclude: ['node_modules', 'dist', '.next', 'coverage', '*.test.*', '*.spec.*'],
      languages: ['typescript', 'javascript'],
      max_file_size_kb: 500,
      follow_symlinks: false,
    },
    frameworks: {
      detect: true,
      overrides: {},
    },
    features: {
      detection: 'import_analysis',
      manual_overrides: {},
    },
    layers: {
      frontend: ['src/components/**', 'src/pages/**', 'src/routes/*.tsx'],
      backend: ['src/lib/*.server.*', 'src/routes/api.*', 'src/server/**'],
      shared: ['src/types/**', 'src/utils/**'],
      test: ['__tests__/**', '*.spec.*', '*.test.*'],
      config: ['prisma/**', '*.config.*', 'package.json'],
    },
    test_mapping: {
      convention: 'co-located',
      patterns: [],
    },
    boundaries: {
      enforce: false,
      allowed_cross_imports: [],
    },
    check: {
      severity: {
        'import-exists': 'error',
        'export-exists': 'error',
        'model-name': 'error',
        'enum-value': 'error',
        'fn-signature': 'warning',
        'fn-exists': 'warning',
        'type-field': 'warning',
        'boundary': 'warning',
        'test-exists': 'info',
        'env-var-defined': 'info',
        'deprecated': 'warning',
      },
      ignore: [],
    },
    vault: {
      output_dir: '.kodegraf/vault',
      include_mermaid: true,
      include_hallucinations: true,
      slug_style: 'dash',
    },
    git: {
      use_blame: true,
      recent_window_days: 7,
      stale_threshold_days: 90,
    },
    cross_language_edges: [],
    plugins: [],
  };
}

// ── Deep merge ───────────────────────────────────────────────────────

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

export function deepMerge<T extends Record<string, unknown>>(
  defaults: T,
  overrides: Record<string, unknown>,
): T {
  const result: Record<string, unknown> = { ...defaults };
  for (const key of Object.keys(overrides)) {
    const defaultVal = (defaults as Record<string, unknown>)[key];
    const overrideVal = overrides[key];
    if (isPlainObject(defaultVal) && isPlainObject(overrideVal)) {
      result[key] = deepMerge(
        defaultVal as Record<string, unknown>,
        overrideVal as Record<string, unknown>,
      );
    } else {
      result[key] = overrideVal;
    }
  }
  return result as T;
}

// ── Validation ───────────────────────────────────────────────────────

export interface ConfigValidationError {
  field: string;
  message: string;
}

export function validateConfig(config: KodegrafConfig): ConfigValidationError[] {
  const errors: ConfigValidationError[] = [];

  // Validate version
  if (!config.version) {
    errors.push({ field: 'version', message: 'version is required' });
  }

  // Validate scan.include is non-empty array of strings
  if (!Array.isArray(config.scan?.include) || config.scan.include.length === 0) {
    errors.push({ field: 'scan.include', message: 'scan.include must be a non-empty array of glob patterns' });
  }

  // Validate scan.exclude is array
  if (config.scan?.exclude !== undefined && !Array.isArray(config.scan.exclude)) {
    errors.push({ field: 'scan.exclude', message: 'scan.exclude must be an array of glob patterns' });
  }

  // Validate scan.languages
  if (Array.isArray(config.scan?.languages)) {
    for (const lang of config.scan.languages) {
      if (!VALID_LANGUAGES.has(lang)) {
        errors.push({
          field: 'scan.languages',
          message: `Unknown language "${lang}". Valid: ${[...VALID_LANGUAGES].join(', ')}`,
        });
      }
    }
  }

  // Validate max_file_size_kb
  if (
    config.scan?.max_file_size_kb !== undefined &&
    (typeof config.scan.max_file_size_kb !== 'number' || config.scan.max_file_size_kb <= 0)
  ) {
    errors.push({
      field: 'scan.max_file_size_kb',
      message: 'scan.max_file_size_kb must be a positive number',
    });
  }

  // Validate severity values
  if (config.check?.severity) {
    for (const [key, val] of Object.entries(config.check.severity)) {
      if (!VALID_SEVERITIES.has(val)) {
        errors.push({
          field: `check.severity.${key}`,
          message: `Invalid severity "${val}". Must be one of: error, warning, info`,
        });
      }
    }
  }

  return errors;
}

// ── Loader ───────────────────────────────────────────────────────────

export const CONFIG_DIR = '.kodegraf';
export const CONFIG_FILE = 'config.json';

export function getConfigPath(projectRoot: string): string {
  return join(projectRoot, CONFIG_DIR, CONFIG_FILE);
}

export function loadConfig(projectRoot: string): KodegrafConfig {
  const configPath = getConfigPath(projectRoot);
  const defaults = getDefaultConfig();

  if (!existsSync(configPath)) {
    return defaults;
  }

  let raw: string;
  try {
    raw = readFileSync(configPath, 'utf-8');
  } catch {
    return defaults;
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error(`Invalid JSON in ${configPath}`);
  }

  const merged = deepMerge(defaults as unknown as Record<string, unknown>, parsed) as KodegrafConfig;

  const errors = validateConfig(merged);
  if (errors.length > 0) {
    const messages = errors.map((e) => `  - ${e.field}: ${e.message}`).join('\n');
    throw new Error(`Config validation errors in ${configPath}:\n${messages}`);
  }

  return merged;
}
