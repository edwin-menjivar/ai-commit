/**
 * AI Commit Tool - Model Output Cleanup
 *
 * @author Edwin Menjivar
 * @copyright © 2024 Edwin Menjivar
 * @description Turns raw model output into a usable commit message or list of branch names
 */

/** Strip a Markdown code fence that wraps the whole text. */
const stripCodeFence = (text: string): string => {
  const match = /^```[\w-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/.exec(text.trim());
  return match ? match[1] : text;
};

/** Strip a matching pair of quotes or backticks around a single line. */
const stripWrappingQuotes = (line: string): string => {
  const match = /^(["'`])(.*)\1$/.exec(line.trim());
  return match ? match[2].trim() : line.trim();
};

/** Drop a label the model sometimes adds, such as "Commit message:". */
const stripLabel = (line: string): string =>
  line.replace(/^(?:\*\*)?(?:commit message|message|subject|title)(?::\s*\*\*|\*\*\s*:|:)\s*/i, '');

export interface CommitMessage {
  subject: string;
  body: string;
}

/**
 * Clean up a generated commit message.
 *
 * Models wrap the answer in code fences or quotes, prefix it with a label, or
 * add commentary after the message often enough that committing the raw text
 * would embarrass the user. The subject is the first non-empty line; the body
 * is everything after it, when a body was asked for.
 */
export const parseCommitMessage = (raw: string, { body = false } = {}): CommitMessage => {
  const lines = stripCodeFence(raw)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd());

  const firstIndex = lines.findIndex((line) => line.trim() !== '');
  if (firstIndex === -1) return { subject: '', body: '' };

  const subject = stripWrappingQuotes(stripLabel(lines[firstIndex].trim()));

  if (!body) return { subject, body: '' };

  const rest = lines
    .slice(firstIndex + 1)
    .join('\n')
    .trim()
    .replace(/^(?:\*\*)?body(?::\s*\*\*|\*\*\s*:|:)\s*\n?/i, '')
    .trim();

  return { subject, body: rest };
};

/** The message as it should be passed to `git commit -m`. */
export const formatCommitMessage = ({ subject, body }: CommitMessage): string =>
  body ? `${subject}\n\n${body}` : subject;

/** One-step convenience: raw model output to a commit message string. */
export const cleanCommitMessage = (raw: string, options: { body?: boolean } = {}): string =>
  formatCommitMessage(parseCommitMessage(raw, options));

/** Characters git and the shell are both happy with; AI-suggested names should stay conventional. */
export const VALID_BRANCH_NAME = /^[a-z0-9]([a-z0-9._\-/]*[a-z0-9])?$/;

/**
 * Extract branch names from model output, one per line, tolerating numbering,
 * bullets, backticks and trailing punctuation. Names that still do not look
 * like a branch after cleanup are dropped rather than offered to the user.
 */
export const parseBranchSuggestions = (raw: string, limit = 3): string[] => {
  const seen = new Set<string>();
  const names: string[] = [];

  for (const line of stripCodeFence(raw).split('\n')) {
    const cleaned = line
      .trim()
      .replace(/^(?:[-*•]|\d+[.)])\s*/, '') // bullets and numbering
      .replace(/^`+|`+$/g, '') // inline code
      .replace(/[.,;:!?]+$/, '') // trailing punctuation
      .trim()
      .toLowerCase();

    if (!cleaned || cleaned.includes(' ') || !VALID_BRANCH_NAME.test(cleaned)) continue;
    if (seen.has(cleaned)) continue;

    seen.add(cleaned);
    names.push(cleaned);
    if (names.length === limit) break;
  }

  return names;
};
