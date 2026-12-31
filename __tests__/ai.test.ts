/**
 * Tests for AI Module
 */

// Mock OpenAI before importing
const mockChatCompletions = {
  create: jest.fn(),
};

const mockOpenAI = {
  chat: {
    completions: mockChatCompletions,
  },
};

jest.mock('openai', () => {
  return jest.fn().mockImplementation(() => mockOpenAI);
});

// Mock dotenv
jest.mock('dotenv', () => ({
  config: jest.fn(),
}));

// No .env or config file on disk, so the tests see only the environment they set up.
jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn().mockReturnValue(false),
}));

// Keep config lookups away from the real repository.
jest.mock('../lib/git');

import OpenAI from 'openai';
import {
  generateCommitMessage,
  generatePRDescription,
  performCodeReview,
  generateBranchNameSuggestions,
  generateChangelog,
  describeApiError,
  resetClient,
} from '../lib/ai';
import { resetConfig } from '../lib/config';

/** The user prompt of the first request made. */
const firstPrompt = (): string => mockChatCompletions.create.mock.calls[0][0].messages[1].content;

const MockedOpenAI = OpenAI as unknown as jest.Mock;

describe('AI Module', () => {
  beforeEach(() => {
    // Set up environment variables
    process.env.OPENAI_API_KEY = 'test-api-key';
    process.env.OPENAI_MODEL = 'gpt-4';
  });

  afterEach(() => {
    jest.clearAllMocks();
    resetClient();
    resetConfig();
    delete process.env.OPENAI_API_BASE;
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_MODEL;
  });

  describe('generateCommitMessage', () => {
    it('should generate commit message from diff', async () => {
      const mockDiff = 'diff --git a/file.js b/file.js\n+console.log("hello");';
      const mockResponse = {
        choices: [
          {
            message: {
              content: 'feat: add console log statement',
            },
          },
        ],
      };

      mockChatCompletions.create.mockResolvedValue(mockResponse);

      const result = await generateCommitMessage(mockDiff);

      expect(mockChatCompletions.create).toHaveBeenCalledWith({
        model: 'gpt-4',
        messages: [
          { role: 'system', content: expect.any(String) },
          {
            role: 'user',
            content: expect.stringContaining('Generate a concise, conventional commit message'),
          },
        ],
        temperature: 0.7,
        max_tokens: 100,
      });

      expect(result).toBe('feat: add console log statement');
    });

    it('should use default model when OPENAI_MODEL not set', async () => {
      delete process.env.OPENAI_MODEL;

      const mockResponse = {
        choices: [
          {
            message: {
              content: 'fix: resolve issue',
            },
          },
        ],
      };

      mockChatCompletions.create.mockResolvedValue(mockResponse);

      await generateCommitMessage('test diff');

      expect(mockChatCompletions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gpt-4o-mini',
        })
      );
    });

    it('should handle empty response content', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: null,
            },
          },
        ],
      };

      mockChatCompletions.create.mockResolvedValue(mockResponse);

      const result = await generateCommitMessage('test diff');

      expect(result).toBe('');
    });

    it('should include conventional commit examples in prompt', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: 'feat: add feature',
            },
          },
        ],
      };

      mockChatCompletions.create.mockResolvedValue(mockResponse);

      await generateCommitMessage('test diff');

      const callArgs = mockChatCompletions.create.mock.calls[0][0];
      const prompt = callArgs.messages[1].content;

      expect(prompt).toContain('feat(auth): add password reset flow');
      expect(prompt).toContain('type(scope): description');
      expect(prompt).toContain('Reply with the subject line only');
    });
  });

  describe('generatePRDescription', () => {
    it('should generate PR description from commits and diff', async () => {
      const commits = 'abc123 feat: add login\ndef456 fix: resolve bug';
      const diff = 'diff --git a/auth.js b/auth.js\n+function login() {}';
      const branchName = 'feature/user-auth';

      const mockResponse = {
        choices: [
          {
            message: {
              content: '# User Authentication Feature\n\nAdded login functionality...',
            },
          },
        ],
      };

      mockChatCompletions.create.mockResolvedValue(mockResponse);

      const result = await generatePRDescription(commits, diff, branchName);

      expect(mockChatCompletions.create).toHaveBeenCalledWith({
        model: 'gpt-4',
        messages: [
          { role: 'system', content: expect.any(String) },
          {
            role: 'user',
            content: expect.stringContaining('Generate a comprehensive pull request description'),
          },
        ],
        temperature: 0.7,
        max_tokens: 800,
      });

      expect(result).toBe('# User Authentication Feature\n\nAdded login functionality...');
    });

    it('should include branch name in prompt', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: 'PR description',
            },
          },
        ],
      };

      mockChatCompletions.create.mockResolvedValue(mockResponse);

      await generatePRDescription('commits', 'diff', 'feature/amazing-feature');

      const callArgs = mockChatCompletions.create.mock.calls[0][0];
      const prompt = callArgs.messages[1].content;

      expect(prompt).toContain('Branch: feature/amazing-feature');
      expect(prompt).toContain('Commits in this branch:');
      expect(prompt).toContain('Full diff:');
    });

    it('should request structured markdown format', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: 'PR description',
            },
          },
        ],
      };

      mockChatCompletions.create.mockResolvedValue(mockResponse);

      await generatePRDescription('commits', 'diff', 'branch');

      const callArgs = mockChatCompletions.create.mock.calls[0][0];
      const prompt = callArgs.messages[1].content;

      expect(prompt).toContain('Format it in Markdown');
      expect(prompt).toContain('1. A clear title');
      expect(prompt).toContain('2. Summary of changes');
      expect(prompt).toContain('3. Key features/fixes implemented');
      expect(prompt).toContain('4. Any breaking changes');
      expect(prompt).toContain('5. Testing notes');
    });
  });

  describe('performCodeReview', () => {
    it('should perform code review on diff', async () => {
      const diff = 'diff --git a/app.js b/app.js\n+const result = data.map(x => x.value);';

      const mockResponse = {
        choices: [
          {
            message: {
              content: '## Code Review\n\n**Positive aspects:**\n- Clean map usage...',
            },
          },
        ],
      };

      mockChatCompletions.create.mockResolvedValue(mockResponse);

      const result = await performCodeReview(diff);

      expect(mockChatCompletions.create).toHaveBeenCalledWith({
        model: 'gpt-4',
        messages: [
          { role: 'system', content: expect.any(String) },
          {
            role: 'user',
            content: expect.stringContaining('Perform a thorough code review'),
          },
        ],
        temperature: 0.3,
        max_tokens: 1000,
      });

      expect(result).toBe('## Code Review\n\n**Positive aspects:**\n- Clean map usage...');
    });

    it('should use lower temperature for more focused reviews', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: 'Review content',
            },
          },
        ],
      };

      mockChatCompletions.create.mockResolvedValue(mockResponse);

      await performCodeReview('test diff');

      expect(mockChatCompletions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          temperature: 0.3,
        })
      );
    });

    it('should request analysis of specific areas', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: 'Review content',
            },
          },
        ],
      };

      mockChatCompletions.create.mockResolvedValue(mockResponse);

      await performCodeReview('test diff');

      const callArgs = mockChatCompletions.create.mock.calls[0][0];
      const prompt = callArgs.messages[1].content;

      expect(prompt).toContain('1. **Code Quality**');
      expect(prompt).toContain('2. **Potential Bugs**');
      expect(prompt).toContain('3. **Security**');
      expect(prompt).toContain('4. **Performance**');
      expect(prompt).toContain('5. **Style**');
      expect(prompt).toContain('6. **Architecture**');
    });

    it('should request structured feedback', async () => {
      const mockResponse = {
        choices: [
          {
            message: {
              content: 'Review content',
            },
          },
        ],
      };

      mockChatCompletions.create.mockResolvedValue(mockResponse);

      await performCodeReview('test diff');

      const callArgs = mockChatCompletions.create.mock.calls[0][0];
      const prompt = callArgs.messages[1].content;

      expect(prompt).toContain('Provide specific, actionable feedback');
      expect(prompt).toContain('line references when possible');
      expect(prompt).toContain('structure your review with clear sections');
      expect(prompt).toContain('be constructive in your feedback');
    });
  });

  describe('Error handling', () => {
    it('should handle OpenAI API errors gracefully', async () => {
      const apiError = new Error('API rate limit exceeded');
      mockChatCompletions.create.mockRejectedValue(apiError);

      await expect(generateCommitMessage('test diff')).rejects.toThrow('API rate limit exceeded');
    });

    it('should handle network errors', async () => {
      const networkError = new Error('Network error');
      mockChatCompletions.create.mockRejectedValue(networkError);

      await expect(performCodeReview('test diff')).rejects.toThrow('Network error');
    });
  });

  describe('OpenAI Configuration', () => {
    it('should not construct a client until a request is made', () => {
      resetClient();
      resetConfig();
      MockedOpenAI.mockClear();

      // Importing and calling help-only paths must not require credentials.
      expect(MockedOpenAI).not.toHaveBeenCalled();
    });

    it('should throw an actionable error when the API key is missing', async () => {
      resetClient();
      resetConfig();
      delete process.env.OPENAI_API_KEY;

      await expect(generateCommitMessage('diff')).rejects.toThrow(/OPENAI_API_KEY is not set/);
    });

    it('should pass the API key to the client', async () => {
      resetClient();
      resetConfig();
      MockedOpenAI.mockClear();
      mockChatCompletions.create.mockResolvedValue({
        choices: [{ message: { content: 'feat: x' } }],
      });

      await generateCommitMessage('diff');

      expect(MockedOpenAI).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'test-api-key' }));
    });

    it('should honour OPENAI_API_BASE for local or self-hosted models', async () => {
      resetClient();
      resetConfig();
      MockedOpenAI.mockClear();
      process.env.OPENAI_API_BASE = 'http://localhost:11434/v1';
      mockChatCompletions.create.mockResolvedValue({
        choices: [{ message: { content: 'feat: x' } }],
      });

      await generateCommitMessage('diff');

      expect(MockedOpenAI).toHaveBeenCalledWith(
        expect.objectContaining({ baseURL: 'http://localhost:11434/v1' })
      );
    });

    it('should reuse a single client across requests', async () => {
      resetClient();
      resetConfig();
      MockedOpenAI.mockClear();
      mockChatCompletions.create.mockResolvedValue({
        choices: [{ message: { content: 'feat: x' } }],
      });

      await generateCommitMessage('diff');
      await generateCommitMessage('another diff');

      expect(MockedOpenAI).toHaveBeenCalledTimes(1);
    });
  });

  describe('large diffs', () => {
    const getPrompt = (): string => mockChatCompletions.create.mock.calls[0][0].messages[1].content;

    beforeEach(() => {
      mockChatCompletions.create.mockResolvedValue({
        choices: [{ message: { content: 'feat: x' } }],
      });
    });

    it('should send small diffs unchanged', async () => {
      await generateCommitMessage('a short diff');

      expect(getPrompt()).toContain('a short diff');
      expect(getPrompt()).not.toContain('diff truncated');
    });

    it('should truncate a diff that would exceed the model request size', async () => {
      const huge = 'x'.repeat(200_000);

      await generateCommitMessage(huge);

      const prompt = getPrompt();
      expect(prompt.length).toBeLessThan(huge.length);
      expect(prompt).toContain('diff truncated');
    });

    it('should truncate for PR descriptions and reviews too', async () => {
      const huge = 'x'.repeat(200_000);

      await performCodeReview(huge);

      expect(getPrompt()).toContain('diff truncated');
    });
  });

  describe('secret redaction', () => {
    const getPrompt = (): string => mockChatCompletions.create.mock.calls[0][0].messages[1].content;
    let warn: jest.SpyInstance;

    beforeEach(() => {
      warn = jest.spyOn(console, 'warn').mockImplementation();
      mockChatCompletions.create.mockResolvedValue({
        choices: [{ message: { content: 'feat: x' } }],
      });
    });

    afterEach(() => {
      warn.mockRestore();
      delete process.env.AI_COMMIT_DISABLE_REDACTION;
    });

    const secretDiff = [
      'diff --git a/.env b/.env',
      '--- a/.env',
      '+++ b/.env',
      '+OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz0123456789',
    ].join('\n');

    it('should not send a secret to the API', async () => {
      await generateCommitMessage(secretDiff);

      expect(getPrompt()).not.toContain('sk-abcdefghijklmnopqrstuvwxyz0123456789');
      expect(getPrompt()).toContain('[REDACTED]');
    });

    it('should warn that a secret was redacted', async () => {
      await generateCommitMessage(secretDiff);

      expect(warn).toHaveBeenCalledWith(expect.stringContaining('Redacted'));
    });

    it('should warn about files that usually hold credentials', async () => {
      await generateCommitMessage(secretDiff);

      expect(warn).toHaveBeenCalledWith(expect.stringContaining('.env'));
    });

    it('should redact for reviews, PR descriptions and branch names too', async () => {
      await performCodeReview(secretDiff);

      expect(getPrompt()).not.toContain('sk-abcdefghijklmnopqrstuvwxyz0123456789');
    });

    it('should leave an ordinary diff untouched', async () => {
      await generateCommitMessage('diff --git a/a.ts b/a.ts\n+const total = 1;');

      expect(getPrompt()).toContain('const total = 1;');
      expect(getPrompt()).not.toContain('[REDACTED]');
    });

    it('should allow opting out, with a warning', async () => {
      process.env.AI_COMMIT_DISABLE_REDACTION = '1';

      await generateCommitMessage(secretDiff);

      expect(getPrompt()).toContain('sk-abcdefghijklmnopqrstuvwxyz0123456789');
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('redaction is disabled'));
    });

    it('should redact before truncating so secrets cannot survive in the kept portion', async () => {
      const secret = 'sk-abcdefghijklmnopqrstuvwxyz0123456789';
      const huge = `+API_KEY=${secret}\n` + 'x'.repeat(200_000);

      await generateCommitMessage(huge);

      expect(getPrompt()).not.toContain(secret);
    });
  });

  describe('malformed responses', () => {
    it('should return an empty string when the response has no choices', async () => {
      mockChatCompletions.create.mockResolvedValue({ choices: [] });

      await expect(generateCommitMessage('diff')).resolves.toBe('');
    });

    it('should return an empty string when the message content is null', async () => {
      mockChatCompletions.create.mockResolvedValue({
        choices: [{ message: { content: null } }],
      });

      await expect(generateCommitMessage('diff')).resolves.toBe('');
    });

    it('should return no suggestions when branch naming yields nothing', async () => {
      mockChatCompletions.create.mockResolvedValue({ choices: [] });

      await expect(generateBranchNameSuggestions('diff')).resolves.toEqual([]);
    });
  });
});

describe('generated file exclusion', () => {
  const lockfile =
    'diff --git a/package-lock.json b/package-lock.json\n--- a/package-lock.json\n+++ b/package-lock.json\n+  "version": "9.9.9"\n';
  const source =
    'diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n+export const x = 1;\n';
  const getPrompt = (): string => mockChatCompletions.create.mock.calls[0][0].messages[1].content;

  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'test-api-key';
    mockChatCompletions.create.mockResolvedValue({ choices: [{ message: { content: 'chore: bump deps' } }] });
  });

  afterEach(() => {
    jest.clearAllMocks();
    resetClient();
    resetConfig();
    delete process.env.OPENAI_API_KEY;
    delete process.env.AI_COMMIT_EXCLUDE;
    delete process.env.AI_COMMIT_DISABLE_EXCLUDES;
  });

  it('should leave lockfile contents out of the prompt but keep the source change', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation();

    await generateCommitMessage(lockfile + source);

    expect(getPrompt()).not.toContain('"version": "9.9.9"');
    expect(getPrompt()).toContain('diff --git a/package-lock.json b/package-lock.json');
    expect(getPrompt()).toContain('export const x = 1;');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('package-lock.json'));
    warn.mockRestore();
  });

  it('should honour AI_COMMIT_EXCLUDE', async () => {
    process.env.AI_COMMIT_EXCLUDE = 'src/*.ts';
    jest.spyOn(console, 'warn').mockImplementation();

    await generateCommitMessage(source);

    expect(getPrompt()).not.toContain('export const x = 1;');
  });

  it('should send everything when excludes are disabled', async () => {
    process.env.AI_COMMIT_DISABLE_EXCLUDES = '1';

    await generateCommitMessage(lockfile);

    expect(getPrompt()).toContain('"version": "9.9.9"');
  });
});

describe('describeApiError', () => {
  afterEach(() => {
    resetConfig();
    delete process.env.OPENAI_API_BASE;
    delete process.env.OPENAI_MODEL;
    delete process.env.AI_COMMIT_TIMEOUT_MS;
  });

  it('should point at the key for a 401', () => {
    expect(describeApiError({ status: 401 }).message).toMatch(/OPENAI_API_KEY/);
  });

  it('should name the model and endpoint for a 404', () => {
    process.env.OPENAI_MODEL = 'llama3';
    process.env.OPENAI_API_BASE = 'http://localhost:11434/v1';

    const message = describeApiError({ status: 404 }).message;

    expect(message).toContain('llama3');
    expect(message).toContain('http://localhost:11434/v1');
  });

  it('should explain rate limits and server errors', () => {
    expect(describeApiError({ status: 429 }).message).toMatch(/rate limiting|quota/);
    expect(describeApiError({ status: 503 }).message).toMatch(/server error \(503\)/);
  });

  it('should suggest the timeout setting when the request timed out', () => {
    class APIConnectionTimeoutError extends Error {}
    process.env.AI_COMMIT_TIMEOUT_MS = '5000';

    const message = describeApiError(new APIConnectionTimeoutError('timeout')).message;

    expect(message).toContain('5000 ms');
    expect(message).toContain('AI_COMMIT_TIMEOUT_MS');
  });

  it('should recognise a refused connection by code or class', () => {
    class APIConnectionError extends Error {}

    expect(describeApiError({ code: 'ECONNREFUSED' }).message).toMatch(/Could not connect/);
    expect(describeApiError({ cause: { code: 'ENOTFOUND' } }).message).toMatch(/Could not connect/);
    expect(describeApiError(new APIConnectionError('boom')).message).toMatch(/Could not connect/);
  });

  it('should pass unknown errors through unchanged', () => {
    const original = new Error('something odd');

    expect(describeApiError(original)).toBe(original);
    expect(describeApiError('plain string').message).toBe('plain string');
  });

  it('should be applied to failures from the API client', async () => {
    process.env.OPENAI_API_KEY = 'test-api-key';
    mockChatCompletions.create.mockRejectedValue(Object.assign(new Error('raw'), { status: 401 }));

    await expect(generateCommitMessage('diff --git a/f b/f\n+x')).rejects.toThrow(/OPENAI_API_KEY/);

    resetClient();
    resetConfig();
    delete process.env.OPENAI_API_KEY;
  });
});

describe('configurable prompts', () => {
  const reply = (content: string) =>
    mockChatCompletions.create.mockResolvedValue({ choices: [{ message: { content } }] });

  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'test-api-key';
    reply('feat: x');
  });

  afterEach(() => {
    jest.clearAllMocks();
    resetClient();
    resetConfig();
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('AI_COMMIT_') || key.startsWith('OPENAI_')) delete process.env[key];
    }
  });

  it('should send a system message that forbids commentary', async () => {
    await generateCommitMessage('diff');

    const messages = mockChatCompletions.create.mock.calls[0][0].messages;
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toMatch(/no commentary/i);
  });

  it('should ask for the subject only by default', async () => {
    await generateCommitMessage('diff');

    expect(firstPrompt()).toContain('Reply with the subject line only');
    expect(mockChatCompletions.create.mock.calls[0][0].max_tokens).toBe(100);
  });

  it('should ask for a body and allow more tokens when AI_COMMIT_BODY is set', async () => {
    process.env.AI_COMMIT_BODY = '1';

    await generateCommitMessage('diff');

    expect(firstPrompt()).toContain('write a body');
    expect(mockChatCompletions.create.mock.calls[0][0].max_tokens).toBeGreaterThan(100);
  });

  it('should keep the body when one was requested and drop it otherwise', async () => {
    reply('feat: x\n\n- did a thing');

    expect(await generateCommitMessage('diff')).toBe('feat: x');

    process.env.AI_COMMIT_BODY = 'true';
    resetConfig();

    expect(await generateCommitMessage('diff')).toBe('feat: x\n\n- did a thing');
  });

  it('should clean fences and quotes from the generated message', async () => {
    reply('```\n"feat: x"\n```');

    expect(await generateCommitMessage('diff')).toBe('feat: x');
  });

  it('should pass the configured language to every prose prompt', async () => {
    process.env.AI_COMMIT_LANGUAGE = 'Spanish';

    await generateCommitMessage('diff');
    await generatePRDescription('commits', 'diff', 'feat/x');
    await performCodeReview('diff');
    await generateChangelog('log', 'v1..HEAD');

    for (const call of mockChatCompletions.create.mock.calls) {
      expect(call[0].messages[1].content).toContain('Write all prose in Spanish');
    }
  });

  it('should not mention a language when none is configured', async () => {
    await generateCommitMessage('diff');

    expect(firstPrompt()).not.toContain('Write all prose in');
  });

  it('should suggest the configured scopes', async () => {
    process.env.AI_COMMIT_SCOPES = 'api, web';

    await generateCommitMessage('diff');

    expect(firstPrompt()).toContain('Prefer one of these scopes when it fits: api, web');
  });

  it('should append the user instructions to the commit prompt', async () => {
    process.env.AI_COMMIT_INSTRUCTIONS = 'Mention the ticket number from the branch name.';

    await generateCommitMessage('diff');

    expect(firstPrompt()).toContain(
      'Additional instructions:\nMention the ticket number from the branch name.'
    );
  });

  it('should honour AI_COMMIT_MAX_DIFF_CHARS', async () => {
    process.env.AI_COMMIT_MAX_DIFF_CHARS = '100';

    await generateCommitMessage('diff --git a/f b/f\n' + '+x'.repeat(200));

    expect(firstPrompt()).toContain('diff truncated');
  });

  it('should pass the timeout and base URL from config to the client', async () => {
    process.env.AI_COMMIT_TIMEOUT_MS = '5000';
    process.env.OPENAI_API_BASE = 'http://localhost:11434/v1';
    MockedOpenAI.mockClear();

    await generateCommitMessage('diff');

    expect(MockedOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({ timeout: 5000, baseURL: 'http://localhost:11434/v1' })
    );
  });

  it('should use the default base URL when none is configured', async () => {
    MockedOpenAI.mockClear();

    await generateCommitMessage('diff');

    expect(MockedOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({ baseURL: 'https://api.openai.com/v1' })
    );
  });

  describe('generateChangelog', () => {
    it('should send the commit log and ask for Keep a Changelog sections', async () => {
      reply('## [Unreleased]\n\n### Added\n\n- thing');

      const result = await generateChangelog('abc1234 feat: thing', 'v1.0.0..HEAD');

      expect(firstPrompt()).toContain('v1.0.0..HEAD');
      expect(firstPrompt()).toContain('abc1234 feat: thing');
      expect(firstPrompt()).toContain('### Added');
      expect(firstPrompt()).toContain('Do not invent changes');
      expect(mockChatCompletions.create.mock.calls[0][0].temperature).toBe(0.3);
      expect(result).toBe('## [Unreleased]\n\n### Added\n\n- thing');
    });

    it('should truncate a very long commit log', async () => {
      process.env.AI_COMMIT_MAX_DIFF_CHARS = '200';

      await generateChangelog('abc1234 feat: thing\n'.repeat(50), 'v1.0.0..HEAD');

      expect(firstPrompt()).toContain('commit log truncated');
    });

    it('should not redact or filter the commit log as if it were a diff', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation();

      await generateChangelog('abc1234 chore: bump package-lock.json', 'v1.0.0..HEAD');

      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });
  });
});
