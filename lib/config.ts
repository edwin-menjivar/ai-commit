/**
 * AI Commit Tool - Configuration
 *
 * @author Edwin Menjivar
 * @copyright © 2024 Edwin Menjivar
 * @description Resolves settings from defaults, config files, environment variables and CLI flags
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getRepoRoot } from './git';

/** Every tunable setting, fully resolved. */
export interface Config {
  /** Model name sent to the API. */
  model: string;
  /** Base URL of an OpenAI-compatible server. */
  apiBase: string;
  /** How long to wait for a response. */
  timeoutMs: number;
  /** Language for generated prose, e.g. "Spanish". Empty means the model's default (English). */
  language: string;
  /** Free-form instructions appended to the commit message prompt. */
  instructions: string;
  /** Ask for a commit body as well as a subject line. */
  body: boolean;
  /** Extra globs for files whose contents are left out of the diff. */
  exclude: string[];
  /** Send every file, lockfiles included. */
  disableExcludes: boolean;
  /** Send diffs without redacting secrets. */
  disableRedaction: boolean;
  /** Diffs longer than this are truncated before sending. */
  maxDiffChars: number;
  /** Scopes the model should prefer in `type(scope): description`. */
  scopes: string[];
}

export type ConfigKey = keyof Config;

/** Where a value came from, most specific wins. */
export type ConfigSource = 'default' | 'user config' | 'repo config' | 'environment' | 'flag';

export interface ResolvedConfig {
  values: Config;
  sources: Record<ConfigKey, ConfigSource>;
  /** Config files that were actually read, in the order they were applied. */
  files: string[];
}

export const DEFAULTS: Config = {
  model: 'gpt-4o-mini',
  apiBase: 'https://api.openai.com/v1',
  // Local models on modest hardware can take a while on a large diff, so this is generous.
  timeoutMs: 120_000,
  language: '',
  instructions: '',
  body: false,
  exclude: [],
  disableExcludes: false,
  disableRedaction: false,
  // Models reject oversized requests outright, so trim very large diffs rather
  // than letting the whole command fail on a big branch.
  maxDiffChars: 48_000,
  scopes: [],
};

export const CONFIG_KEYS = Object.keys(DEFAULTS) as ConfigKey[];

/** Environment variable for each setting. */
export const ENV_VARS: Record<ConfigKey, string> = {
  model: 'OPENAI_MODEL',
  apiBase: 'OPENAI_API_BASE',
  timeoutMs: 'AI_COMMIT_TIMEOUT_MS',
  language: 'AI_COMMIT_LANGUAGE',
  instructions: 'AI_COMMIT_INSTRUCTIONS',
  body: 'AI_COMMIT_BODY',
  exclude: 'AI_COMMIT_EXCLUDE',
  disableExcludes: 'AI_COMMIT_DISABLE_EXCLUDES',
  disableRedaction: 'AI_COMMIT_DISABLE_REDACTION',
  maxDiffChars: 'AI_COMMIT_MAX_DIFF_CHARS',
  scopes: 'AI_COMMIT_SCOPES',
};

/** Name of the per-repository config file, looked up at the repository root. */
export const REPO_CONFIG_FILENAME = '.ai-commit.json';

/** Per-user config directory. Honours XDG_CONFIG_HOME, defaulting to ~/.config. */
export const userConfigDir = (): string => {
  const configHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(configHome, 'ai-commit');
};

/** Per-user .env file, for a globally installed CLI that has no project root to put a .env in. */
export const userConfigPath = (): string => path.join(userConfigDir(), '.env');

/** Per-user JSON settings file. Holds preferences, never credentials. */
export const userSettingsPath = (): string => path.join(userConfigDir(), 'config.json');

/** Per-repository settings file, or null outside a repository. */
export const repoConfigPath = (): string | null => {
  const root = getRepoRoot();
  return root ? path.join(root, REPO_CONFIG_FILENAME) : null;
};

type Partialish = Partial<Record<ConfigKey, unknown>>;

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);
const FALSE_VALUES = new Set(['0', 'false', 'no', 'off', '']);

const splitList = (value: string): string[] =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

/**
 * Coerce a raw value (from JSON or an environment string) to the type the key
 * expects. Throws with the offending key so a typo in a config file is reported
 * rather than silently ignored.
 */
const coerce = (key: ConfigKey, raw: unknown, origin: string): Config[ConfigKey] => {
  const expected = DEFAULTS[key];
  const fail = (): never => {
    throw new Error(`Invalid value for "${key}" in ${origin}: expected ${describeType(expected)}.`);
  };

  if (typeof expected === 'boolean') {
    if (typeof raw === 'boolean') return raw;
    if (typeof raw === 'string') {
      const normalized = raw.trim().toLowerCase();
      if (TRUE_VALUES.has(normalized)) return true;
      if (FALSE_VALUES.has(normalized)) return false;
    }
    return fail();
  }

  if (typeof expected === 'number') {
    const value = typeof raw === 'string' ? Number(raw.trim()) : raw;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fail();
    return value;
  }

  if (Array.isArray(expected)) {
    if (typeof raw === 'string') return splitList(raw);
    if (Array.isArray(raw) && raw.every((item) => typeof item === 'string')) {
      return raw.map((item) => item.trim()).filter(Boolean);
    }
    return fail();
  }

  if (typeof raw !== 'string') return fail();
  return raw.trim();
};

const describeType = (value: unknown): string => {
  if (typeof value === 'boolean') return 'true or false';
  if (typeof value === 'number') return 'a positive number';
  if (Array.isArray(value)) return 'a list of strings';
  return 'a string';
};

/** Keys that must never live in a JSON config file. */
const FORBIDDEN_FILE_KEYS = ['apiKey', 'api_key', 'openaiApiKey', 'OPENAI_API_KEY'];

/**
 * Read one JSON config file. Returns null when it does not exist; throws on
 * malformed JSON, since a file the user wrote and that we then ignore would be
 * a confusing failure mode.
 */
export const readConfigFile = (file: string): Partialish | null => {
  if (!fs.existsSync(file)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Could not parse ${file}: ${error instanceof Error ? error.message : error}`);
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${file} must contain a JSON object.`);
  }

  const record = parsed as Record<string, unknown>;
  const result: Partialish = {};

  for (const [key, value] of Object.entries(record)) {
    if (key.startsWith('$') || key.startsWith('//')) continue; // $schema, comments

    if (FORBIDDEN_FILE_KEYS.includes(key)) {
      throw new Error(
        `${file} contains "${key}". Credentials do not belong in a config file; put OPENAI_API_KEY in ${userConfigPath()} or export it in your shell.`
      );
    }

    if (!(CONFIG_KEYS as string[]).includes(key)) {
      console.warn(`⚠️  Ignoring unknown setting "${key}" in ${file}.`);
      continue;
    }

    result[key as ConfigKey] = coerce(key as ConfigKey, value, file);
  }

  return result;
};

/** Settings taken from the environment. Empty strings count as unset. */
const readEnv = (env: NodeJS.ProcessEnv): Partialish => {
  const result: Partialish = {};

  for (const key of CONFIG_KEYS) {
    const raw = env[ENV_VARS[key]];
    if (raw === undefined || raw === '') continue;
    result[key] = coerce(key, raw, `environment variable ${ENV_VARS[key]}`);
  }

  return result;
};

/** Values set on the command line for this run. */
let overrides: Partialish = {};

/** Apply CLI flags. They beat every other source. */
export const setOverrides = (values: Partial<Config>): void => {
  overrides = { ...overrides, ...values };
  cached = undefined;
};

let cached: ResolvedConfig | undefined;

/** Forget the cached configuration. Exported for tests and for changing settings at runtime. */
export const resetConfig = (): void => {
  cached = undefined;
  overrides = {};
};

/**
 * Resolve the configuration, lowest precedence first: defaults, the user's
 * config.json, the repository's .ai-commit.json, environment variables (which
 * include anything loaded from a .env file), then command-line flags.
 */
export const resolveConfig = (env: NodeJS.ProcessEnv = process.env): ResolvedConfig => {
  const values: Config = { ...DEFAULTS };
  const sources = Object.fromEntries(CONFIG_KEYS.map((key) => [key, 'default'])) as Record<
    ConfigKey,
    ConfigSource
  >;
  const files: string[] = [];

  const apply = (layer: Partialish | null, source: ConfigSource): void => {
    if (!layer) return;
    for (const key of CONFIG_KEYS) {
      if (layer[key] === undefined) continue;
      (values as Record<ConfigKey, unknown>)[key] = layer[key];
      sources[key] = source;
    }
  };

  const userFile = userSettingsPath();
  const userLayer = readConfigFile(userFile);
  if (userLayer) files.push(userFile);
  apply(userLayer, 'user config');

  const repoFile = repoConfigPath();
  if (repoFile && repoFile !== userFile) {
    const repoLayer = readConfigFile(repoFile);
    if (repoLayer) files.push(repoFile);
    apply(repoLayer, 'repo config');
  }

  apply(readEnv(env), 'environment');
  apply(overrides, 'flag');

  return { values, sources, files };
};

/** The resolved configuration, computed once per process (or until reset). */
export const getConfig = (): Config => {
  if (!cached) cached = resolveConfig();
  return cached.values;
};

/** Mask a credential so it can be shown without leaking it. */
export const maskSecret = (secret: string): string => {
  if (secret.length <= 8) return '*'.repeat(secret.length);
  return `${secret.slice(0, 3)}…${secret.slice(-4)}`;
};

const formatValue = (value: Config[ConfigKey]): string => {
  if (Array.isArray(value)) return value.length === 0 ? '(none)' : value.join(', ');
  if (typeof value === 'string') return value === '' ? '(none)' : JSON.stringify(value);
  return String(value);
};

/** Human-readable report of every setting, its value and where it came from. */
export const describeConfig = (env: NodeJS.ProcessEnv = process.env): string => {
  const { values, sources, files } = resolveConfig(env);
  const lines: string[] = [];

  const apiKey = env.OPENAI_API_KEY;
  lines.push(
    `${'OPENAI_API_KEY'.padEnd(28)} ${(apiKey ? maskSecret(apiKey) : '(not set)').padEnd(36)} environment`
  );

  for (const key of CONFIG_KEYS) {
    lines.push(`${ENV_VARS[key].padEnd(28)} ${formatValue(values[key]).padEnd(36)} ${sources[key]}`);
  }

  lines.push('');
  lines.push('Config files:');
  const repoFile = repoConfigPath();
  for (const file of [userSettingsPath(), repoFile]) {
    if (!file) continue;
    lines.push(`  ${file}  ${files.includes(file) ? '(read)' : '(not found)'}`);
  }
  if (!repoFile)
    lines.push(`  ${REPO_CONFIG_FILENAME} is read from the repository root when inside a repository.`);
  lines.push(`  Credentials: ${userConfigPath()} or ./.env`);

  return lines.join('\n');
};
