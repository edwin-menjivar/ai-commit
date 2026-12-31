/**
 * Tests for Configuration Module
 */

import * as fs from 'fs';
import * as os from 'os';
import * as gitModule from '../lib/git';
import {
  DEFAULTS,
  resolveConfig,
  getConfig,
  resetConfig,
  setOverrides,
  readConfigFile,
  describeConfig,
  maskSecret,
  userConfigPath,
  userSettingsPath,
  repoConfigPath,
} from '../lib/config';

jest.mock('fs');
jest.mock('../lib/git');

const mockFs = fs as jest.Mocked<typeof fs>;
const mockGit = gitModule as jest.Mocked<typeof gitModule>;
const mockConsoleWarn = jest.spyOn(console, 'warn').mockImplementation();

const HOME = os.homedir();
const USER_FILE = `${HOME}/.config/ai-commit/config.json`;
const REPO_FILE = '/repo/.ai-commit.json';

/** Pretend these files exist with the given JSON contents. */
const withFiles = (files: Record<string, unknown>) => {
  mockFs.existsSync.mockImplementation((file) => Object.prototype.hasOwnProperty.call(files, String(file)));
  mockFs.readFileSync.mockImplementation((file) => {
    const content = files[String(file)];
    return typeof content === 'string' ? content : JSON.stringify(content);
  });
};

describe('Config Module', () => {
  const env = { ...process.env };

  beforeEach(() => {
    delete process.env.XDG_CONFIG_HOME;
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('AI_COMMIT_') || key.startsWith('OPENAI_')) delete process.env[key];
    }
    mockGit.getRepoRoot.mockReturnValue('/repo');
    withFiles({});
  });

  afterEach(() => {
    resetConfig();
    jest.clearAllMocks();
    process.env = { ...env };
  });

  describe('paths', () => {
    it('should put the user files under ~/.config/ai-commit by default', () => {
      expect(userConfigPath()).toBe(`${HOME}/.config/ai-commit/.env`);
      expect(userSettingsPath()).toBe(USER_FILE);
    });

    it('should honour XDG_CONFIG_HOME', () => {
      process.env.XDG_CONFIG_HOME = '/xdg';

      expect(userConfigPath()).toBe('/xdg/ai-commit/.env');
      expect(userSettingsPath()).toBe('/xdg/ai-commit/config.json');
    });

    it('should look for the repo config at the repository root', () => {
      expect(repoConfigPath()).toBe(REPO_FILE);
    });

    it('should have no repo config outside a repository', () => {
      mockGit.getRepoRoot.mockReturnValue(null);

      expect(repoConfigPath()).toBeNull();
    });
  });

  describe('resolveConfig', () => {
    it('should return the defaults when nothing is configured', () => {
      const { values, sources, files } = resolveConfig();

      expect(values).toEqual(DEFAULTS);
      expect(files).toEqual([]);
      expect(new Set(Object.values(sources))).toEqual(new Set(['default']));
    });

    it('should read the user config file', () => {
      withFiles({ [USER_FILE]: { model: 'gpt-4o', body: true } });

      const { values, sources, files } = resolveConfig();

      expect(values.model).toBe('gpt-4o');
      expect(values.body).toBe(true);
      expect(sources.model).toBe('user config');
      expect(files).toEqual([USER_FILE]);
    });

    it('should let the repo config override the user config', () => {
      withFiles({
        [USER_FILE]: { model: 'gpt-4o', language: 'Spanish' },
        [REPO_FILE]: { model: 'llama3' },
      });

      const { values, sources, files } = resolveConfig();

      expect(values.model).toBe('llama3');
      expect(values.language).toBe('Spanish');
      expect(sources.model).toBe('repo config');
      expect(sources.language).toBe('user config');
      expect(files).toEqual([USER_FILE, REPO_FILE]);
    });

    it('should let environment variables override config files', () => {
      withFiles({ [REPO_FILE]: { model: 'llama3', timeoutMs: 5000 } });

      const { values, sources } = resolveConfig({
        OPENAI_MODEL: 'gpt-4o-mini',
        AI_COMMIT_TIMEOUT_MS: '9000',
      });

      expect(values.model).toBe('gpt-4o-mini');
      expect(values.timeoutMs).toBe(9000);
      expect(sources.model).toBe('environment');
    });

    it('should let flags override everything', () => {
      withFiles({ [REPO_FILE]: { model: 'llama3', body: true } });
      setOverrides({ model: 'gpt-4o', body: false });

      const { values, sources } = resolveConfig({ OPENAI_MODEL: 'from-env' });

      expect(values.model).toBe('gpt-4o');
      expect(values.body).toBe(false);
      expect(sources.model).toBe('flag');
      expect(sources.body).toBe('flag');
    });

    it('should ignore empty environment variables', () => {
      const { values, sources } = resolveConfig({ OPENAI_MODEL: '' });

      expect(values.model).toBe(DEFAULTS.model);
      expect(sources.model).toBe('default');
    });

    it('should parse every environment variable into its typed setting', () => {
      const { values } = resolveConfig({
        OPENAI_MODEL: 'gpt-4o',
        OPENAI_API_BASE: 'http://localhost:11434/v1',
        AI_COMMIT_TIMEOUT_MS: '300000',
        AI_COMMIT_LANGUAGE: 'German',
        AI_COMMIT_INSTRUCTIONS: 'Mention the ticket number.',
        AI_COMMIT_BODY: 'true',
        AI_COMMIT_EXCLUDE: 'dist/**, *.snap ,,',
        AI_COMMIT_DISABLE_EXCLUDES: '1',
        AI_COMMIT_DISABLE_REDACTION: 'yes',
        AI_COMMIT_MAX_DIFF_CHARS: '1000',
        AI_COMMIT_SCOPES: 'api,web',
      });

      expect(values).toEqual({
        model: 'gpt-4o',
        apiBase: 'http://localhost:11434/v1',
        timeoutMs: 300000,
        language: 'German',
        instructions: 'Mention the ticket number.',
        body: true,
        exclude: ['dist/**', '*.snap'],
        disableExcludes: true,
        disableRedaction: true,
        maxDiffChars: 1000,
        scopes: ['api', 'web'],
      });
    });

    it.each(['0', 'false', 'no', 'off'])('should read %p as false', (value) => {
      expect(resolveConfig({ AI_COMMIT_BODY: value }).values.body).toBe(false);
    });

    it('should reject a boolean it cannot interpret', () => {
      expect(() => resolveConfig({ AI_COMMIT_BODY: 'maybe' })).toThrow(/AI_COMMIT_BODY.*true or false/);
    });

    it.each(['abc', '-5', '0'])('should reject %p as a timeout', (value) => {
      expect(() => resolveConfig({ AI_COMMIT_TIMEOUT_MS: value })).toThrow(
        /AI_COMMIT_TIMEOUT_MS.*positive number/
      );
    });

    it('should not read the repo config outside a repository', () => {
      mockGit.getRepoRoot.mockReturnValue(null);
      withFiles({ [REPO_FILE]: { model: 'llama3' } });

      expect(resolveConfig().values.model).toBe(DEFAULTS.model);
    });
  });

  describe('readConfigFile', () => {
    it('should return null for a missing file', () => {
      expect(readConfigFile('/nowhere.json')).toBeNull();
    });

    it('should reject malformed JSON with the file name', () => {
      withFiles({ [REPO_FILE]: '{ not json' });

      expect(() => readConfigFile(REPO_FILE)).toThrow(/Could not parse \/repo\/\.ai-commit\.json/);
    });

    it('should reject anything that is not an object', () => {
      withFiles({ [REPO_FILE]: ['model'] });

      expect(() => readConfigFile(REPO_FILE)).toThrow(/must contain a JSON object/);
    });

    it('should warn about and skip unknown keys', () => {
      withFiles({ [REPO_FILE]: { modle: 'gpt-4o', language: 'French' } });

      expect(readConfigFile(REPO_FILE)).toEqual({ language: 'French' });
      expect(mockConsoleWarn).toHaveBeenCalledWith(expect.stringContaining('"modle"'));
    });

    it('should ignore $schema and comment keys silently', () => {
      withFiles({ [REPO_FILE]: { $schema: 'x', '// note': 'y', body: true } });

      expect(readConfigFile(REPO_FILE)).toEqual({ body: true });
      expect(mockConsoleWarn).not.toHaveBeenCalled();
    });

    it('should refuse a file that holds an API key', () => {
      withFiles({ [REPO_FILE]: { apiKey: 'sk-secret' } });

      expect(() => readConfigFile(REPO_FILE)).toThrow(/Credentials do not belong in a config file/);
    });

    it('should type-check values', () => {
      withFiles({ [REPO_FILE]: { exclude: 'dist/**' } });
      expect(readConfigFile(REPO_FILE)).toEqual({ exclude: ['dist/**'] });

      withFiles({ [REPO_FILE]: { exclude: [1, 2] } });
      expect(() => readConfigFile(REPO_FILE)).toThrow(/"exclude".*list of strings/);

      withFiles({ [REPO_FILE]: { body: 'yes' } });
      expect(readConfigFile(REPO_FILE)).toEqual({ body: true });

      withFiles({ [REPO_FILE]: { model: 42 } });
      expect(() => readConfigFile(REPO_FILE)).toThrow(/"model".*a string/);
    });
  });

  describe('getConfig', () => {
    it('should cache the resolved configuration until reset', () => {
      withFiles({ [REPO_FILE]: { model: 'first' } });
      expect(getConfig().model).toBe('first');

      withFiles({ [REPO_FILE]: { model: 'second' } });
      expect(getConfig().model).toBe('first');

      resetConfig();
      expect(getConfig().model).toBe('second');
    });

    it('should pick up overrides set after the first read', () => {
      expect(getConfig().model).toBe(DEFAULTS.model);

      setOverrides({ model: 'gpt-4o' });

      expect(getConfig().model).toBe('gpt-4o');
    });
  });

  describe('describeConfig', () => {
    it('should mask the API key', () => {
      const report = describeConfig({ OPENAI_API_KEY: 'sk-abcdefghijklmnop1234' });

      expect(report).toContain('sk-…1234');
      expect(report).not.toContain('abcdefghijklmnop');
    });

    it('should say when the key is not set', () => {
      expect(describeConfig({})).toContain('(not set)');
    });

    it('should list every setting with its source', () => {
      withFiles({ [REPO_FILE]: { language: 'Spanish' } });

      const report = describeConfig({ OPENAI_MODEL: 'gpt-4o' });

      expect(report).toMatch(/OPENAI_MODEL\s+"gpt-4o"\s+environment/);
      expect(report).toMatch(/AI_COMMIT_LANGUAGE\s+"Spanish"\s+repo config/);
      expect(report).toMatch(/AI_COMMIT_BODY\s+false\s+default/);
      expect(report).toContain(`${REPO_FILE}  (read)`);
      expect(report).toContain(`${USER_FILE}  (not found)`);
    });

    it('should explain where the repo config would be read from outside a repository', () => {
      mockGit.getRepoRoot.mockReturnValue(null);

      expect(describeConfig({})).toContain('.ai-commit.json is read from the repository root');
    });
  });

  describe('maskSecret', () => {
    it('should hide short values completely', () => {
      expect(maskSecret('abc')).toBe('***');
    });

    it('should keep only a prefix and suffix of long values', () => {
      expect(maskSecret('sk-1234567890abcdef')).toBe('sk-…cdef');
    });
  });
});
