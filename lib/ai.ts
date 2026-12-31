/**
 * AI Commit Tool - OpenAI Integration
 *
 * @author Edwin Menjivar
 * @copyright © 2024 Edwin Menjivar
 * @description Prompts and the OpenAI client; every model call goes through here
 */

import OpenAI from 'openai';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import { redactSecrets, findSensitivePaths } from './redact';
import { filterDiff, configuredExcludes } from './diff';
import { getConfig, userConfigPath } from './config';
import { cleanCommitMessage, parseBranchSuggestions } from './message';

export { userConfigPath } from './config';

// Every file that exists is loaded, most specific first. dotenv never
// overrides a value that is already set, so variables exported in the shell
// win, then the repository's own .env, then the package checkout's .env (for
// `npm link` during development), then the user-level config. Loading all of
// them rather than stopping at the first means a project .env that holds only
// unrelated settings does not hide the user's key.
const loadEnv = (): void => {
  const candidates = [
    path.join(process.cwd(), '.env'),
    path.join(__dirname, '..', '..', '.env'),
    path.join(__dirname, '..', '.env'),
    userConfigPath(),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate });
    }
  }
};

loadEnv();

let client: OpenAI | undefined;

/**
 * Build the OpenAI client on first use so that importing this module (in tests,
 * or for `ai-commit help`) never requires credentials.
 */
const getClient = (): OpenAI => {
  if (!client) {
    const apiKey = process.env.OPENAI_API_KEY;

    if (!apiKey) {
      throw new Error(
        'OPENAI_API_KEY is not set. Export it in your shell, or put it in a .env file in the current\n' +
          `directory or in ${userConfigPath()}.\n` +
          'Get a key at https://platform.openai.com/account/api-keys'
      );
    }

    const { apiBase, timeoutMs } = getConfig();

    client = new OpenAI({
      apiKey,
      // Point OPENAI_API_BASE at a local or self-hosted OpenAI-compatible server.
      baseURL: apiBase,
      timeout: timeoutMs,
      maxRetries: 2,
    });
  }

  return client;
};

/** Reset the memoized client. Exported for tests and for changing credentials at runtime. */
export const resetClient = (): void => {
  client = undefined;
};

/** Trim text to a size the model will accept, noting that it was shortened. */
const truncate = (text: string, limit: number, label = 'diff'): string => {
  if (text.length <= limit) return text;

  const omitted = text.length - limit;
  return `${text.slice(0, limit)}\n\n[${label} truncated: ${omitted} more characters omitted]`;
};

/** Leave generated files (lockfiles, bundles, source maps) out of the diff. */
const excludeGeneratedFiles = (diff: string): string => {
  const { text, omitted } = filterDiff(diff, configuredExcludes(getConfig()));

  if (omitted.length > 0) {
    console.warn(
      `ℹ️  Left the contents of ${omitted.length} generated file${omitted.length === 1 ? '' : 's'} out of the diff: ${omitted.join(', ')}`
    );
  }

  return text;
};

/**
 * Drop generated files, strip credentials, then trim to size.
 *
 * Diffs are sent to a third-party API, so anything that looks like a secret is
 * replaced before truncation, so a secret can never be carried along in the
 * kept portion of an oversized diff.
 */
const prepareDiff = (rawDiff: string): string => {
  const { disableRedaction, maxDiffChars } = getConfig();
  const diff = excludeGeneratedFiles(rawDiff);

  if (disableRedaction) {
    console.warn('⚠️  Secret redaction is disabled (AI_COMMIT_DISABLE_REDACTION=1).');
    return truncate(diff, maxDiffChars);
  }

  const sensitive = findSensitivePaths(diff);
  if (sensitive.length > 0) {
    console.warn(
      `⚠️  The diff touches files that usually hold credentials: ${sensitive.join(', ')}\n` +
        '   Their contents are redacted before sending, but consider unstaging them.'
    );
  }

  const { text, count } = redactSecrets(diff);
  if (count > 0) {
    console.warn(`🔒 Redacted ${count} possible secret${count === 1 ? '' : 's'} before sending the diff.`);
  }

  return truncate(text, maxDiffChars);
};

/**
 * Turn an SDK error into a message that says what to fix.
 *
 * Duck-typed on `status`, `code` and the class name rather than instanceof, so
 * it also works when the SDK is mocked or a different client is swapped in.
 */
export const describeApiError = (error: unknown): Error => {
  const err = (error ?? {}) as {
    status?: number;
    code?: string;
    cause?: { code?: string };
    constructor?: { name?: string };
  };
  const status = err.status;
  const code = err.code ?? err.cause?.code;
  const kind = err.constructor?.name;
  const { apiBase: base, model, timeoutMs } = getConfig();

  if (status === 401) {
    return new Error('The API rejected the key (401 Unauthorized). Check OPENAI_API_KEY.');
  }
  if (status === 403) {
    return new Error(
      `The API refused the request (403 Forbidden). The key may not have access to model "${model}".`
    );
  }
  if (status === 404) {
    return new Error(
      `Model "${model}" was not found at ${base} (404). Check OPENAI_MODEL, or pull the model if you run a local server.`
    );
  }
  if (status === 429) {
    return new Error(
      'The API is rate limiting this key or it is out of quota (429). Wait a moment and try again.'
    );
  }
  if (status !== undefined && status >= 500) {
    return new Error(`The API at ${base} returned a server error (${status}). Try again in a little while.`);
  }
  if (kind === 'APIConnectionTimeoutError') {
    return new Error(
      `The request to ${base} timed out after ${timeoutMs} ms. Set AI_COMMIT_TIMEOUT_MS to wait longer, or try a smaller diff.`
    );
  }
  if (kind === 'APIConnectionError' || code === 'ECONNREFUSED' || code === 'ENOTFOUND') {
    return new Error(`Could not connect to ${base}. Is the server running, and is OPENAI_API_BASE correct?`);
  }

  return error instanceof Error ? error : new Error(String(error));
};

const SYSTEM_PROMPT =
  'You are an experienced software engineer helping with git. ' +
  'Base everything you write on the diff and commits you are given and never invent changes. ' +
  'Reply with the requested text only: no preamble, no commentary, no code fences around the whole answer.';

/** Send a prompt and return the trimmed text of the first choice. */
const complete = async (
  prompt: string,
  options: { temperature: number; maxTokens: number }
): Promise<string> => {
  let response;
  try {
    response = await getClient().chat.completions.create({
      model: getConfig().model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: prompt },
      ],
      temperature: options.temperature,
      max_tokens: options.maxTokens,
    });
  } catch (error) {
    throw describeApiError(error);
  }

  return response.choices?.[0]?.message?.content?.trim() || '';
};

/** "Write it in Spanish" when a language is configured; prose only, identifiers stay as they are. */
const languageInstruction = (): string => {
  const { language } = getConfig();
  return language
    ? `Write all prose in ${language}. Keep identifiers, commit types and scopes as they are.\n`
    : '';
};

export const generateCommitMessage = async (diff: string): Promise<string> => {
  const { body, scopes, instructions } = getConfig();

  const bodyRules = body
    ? `- After the subject, leave one blank line and write a body explaining what changed and why, as short bullet points starting with "- ". Skip the body for trivial changes.\n`
    : `- Reply with the subject line only.\n`;
  const scopeRule =
    scopes.length > 0 ? `- Prefer one of these scopes when it fits: ${scopes.join(', ')}.\n` : '';
  const extra = instructions ? `\nAdditional instructions:\n${instructions}\n` : '';

  const prompt = `Generate a concise, conventional commit message for the following git diff.

Rules:
- Subject line format: type(scope): description, e.g. feat(auth): add password reset flow
- Types: feat, fix, docs, style, refactor, perf, test, build, ci, chore. The scope is optional.
- Imperative mood, lowercase, no trailing period, at most 72 characters.
${scopeRule}${bodyRules}${languageInstruction()}${extra}
Git diff:
${prepareDiff(diff)}`;

  const raw = await complete(prompt, { temperature: 0.7, maxTokens: body ? 400 : 100 });
  return cleanCommitMessage(raw, { body });
};

export const generatePRDescription = async (
  commits: string,
  diff: string,
  branchName: string
): Promise<string> => {
  const prompt = `Generate a comprehensive pull request description based on the following information:

Branch: ${branchName}

Commits in this branch:
${commits}

Full diff:
${prepareDiff(diff)}

Please create a well-structured PR description with:
1. A clear title
2. Summary of changes
3. Key features/fixes implemented
4. Any breaking changes (if applicable)
5. Testing notes (if relevant)

${languageInstruction()}Format it in Markdown and make it professional but concise.`;

  return complete(prompt, { temperature: 0.7, maxTokens: 800 });
};

export const performCodeReview = async (diff: string): Promise<string> => {
  const prompt = `Perform a thorough code review on the following git diff. Analyze the code for:

1. **Code Quality**: Best practices, readability, maintainability
2. **Potential Bugs**: Logic errors, edge cases, null checks
3. **Security**: Vulnerabilities, data validation, injection risks
4. **Performance**: Inefficient operations, memory leaks
5. **Style**: Consistency, naming conventions
6. **Architecture**: Design patterns, separation of concerns

Provide specific, actionable feedback with line references when possible.
If the code looks good, mention the positive aspects.

Git diff:
${prepareDiff(diff)}

${languageInstruction()}Please structure your review with clear sections and be constructive in your feedback.`;

  // Lower temperature for more focused, consistent reviews
  return complete(prompt, { temperature: 0.3, maxTokens: 1000 });
};

export const generateBranchNameSuggestions = async (diff: string): Promise<string[]> => {
  const prompt = `Based on the following git diff, suggest 3 conventional branch names.
Follow the format: type/description (e.g., feat/user-authentication, fix/login-bug, docs/api-update).

Rules:
- Use lowercase letters and hyphens only
- Keep names concise (2-4 words max)
- Use conventional prefixes: feat, fix, docs, refactor, test, chore
- Be descriptive but brief

Git diff:
${prepareDiff(diff)}

Return exactly 3 branch name suggestions, one per line, with no numbering or bullets. Just the branch names.`;

  const suggestions = await complete(prompt, { temperature: 0.7, maxTokens: 150 });

  return parseBranchSuggestions(suggestions, 3);
};

/**
 * Summarise a commit log as a Keep a Changelog section. Only commit subjects
 * and bodies are sent, never the diff, so this stays cheap on a long range.
 */
export const generateChangelog = async (commitLog: string, range: string): Promise<string> => {
  const prompt = `Write a changelog section for the commits below (range: ${range}), in the Keep a Changelog style.

Rules:
- Start with the heading "## [Unreleased]" and no other title.
- Group entries under the subheadings "### Added", "### Changed", "### Deprecated", "### Removed", "### Fixed" and "### Security", in that order. Leave out any subheading that would be empty.
- One bullet per user-facing change, written for the people who use the software, not for the developers. Merge commits that belong to the same change into one bullet.
- Leave out internal-only changes (formatting, refactors with no behaviour change, dependency bumps, CI tweaks) unless they affect users.
- Do not invent changes that are not in the commits.
${languageInstruction()}
Commits:
${truncate(commitLog, getConfig().maxDiffChars, 'commit log')}`;

  return complete(prompt, { temperature: 0.3, maxTokens: 1200 });
};
