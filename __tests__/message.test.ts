/**
 * Tests for Model Output Cleanup
 */

import {
  parseCommitMessage,
  formatCommitMessage,
  cleanCommitMessage,
  parseBranchSuggestions,
  VALID_BRANCH_NAME,
} from '../lib/message';

describe('parseCommitMessage', () => {
  it('should keep a clean subject as is', () => {
    expect(parseCommitMessage('feat(auth): add login')).toEqual({
      subject: 'feat(auth): add login',
      body: '',
    });
  });

  it('should trim surrounding whitespace and blank lines', () => {
    expect(parseCommitMessage('\n\n  fix: thing  \n\n').subject).toBe('fix: thing');
  });

  it('should return empty fields for empty output', () => {
    expect(parseCommitMessage('')).toEqual({ subject: '', body: '' });
    expect(parseCommitMessage('   \n  ')).toEqual({ subject: '', body: '' });
  });

  it('should strip a code fence around the whole message', () => {
    expect(parseCommitMessage('```\nfeat: add thing\n```').subject).toBe('feat: add thing');
    expect(parseCommitMessage('```text\nfeat: add thing\n```').subject).toBe('feat: add thing');
  });

  it.each([
    ['"feat: add thing"', 'feat: add thing'],
    ["'feat: add thing'", 'feat: add thing'],
    ['`feat: add thing`', 'feat: add thing'],
  ])('should strip matching wrapping quotes from %p', (raw, expected) => {
    expect(parseCommitMessage(raw).subject).toBe(expected);
  });

  it('should leave an unmatched quote or inline code alone', () => {
    expect(parseCommitMessage('fix: handle `null` input').subject).toBe('fix: handle `null` input');
    expect(parseCommitMessage('fix: say "hello').subject).toBe('fix: say "hello');
  });

  it.each([
    'Commit message: feat: x',
    'commit message: feat: x',
    '**Commit Message:** feat: x',
    'Subject: feat: x',
  ])('should drop the label in %p', (raw) => {
    expect(parseCommitMessage(raw).subject).toBe('feat: x');
  });

  it('should keep only the first line when no body was requested', () => {
    const raw = 'feat: add thing\n\n- did a\n- did b\n\nThis commit does x.';

    expect(parseCommitMessage(raw)).toEqual({ subject: 'feat: add thing', body: '' });
  });

  it('should keep the body when one was requested', () => {
    const raw = 'feat: add thing\n\n- did a\n- did b\n';

    expect(parseCommitMessage(raw, { body: true })).toEqual({
      subject: 'feat: add thing',
      body: '- did a\n- did b',
    });
  });

  it('should strip a "Body:" label from the body', () => {
    const raw = 'feat: add thing\n\nBody:\n- did a';

    expect(parseCommitMessage(raw, { body: true }).body).toBe('- did a');
  });

  it('should handle Windows line endings', () => {
    expect(parseCommitMessage('feat: a\r\n\r\n- b\r\n', { body: true })).toEqual({
      subject: 'feat: a',
      body: '- b',
    });
  });

  it('should strip a fence around a multi-line message', () => {
    const raw = '```\nfeat: a\n\n- b\n- c\n```';

    expect(parseCommitMessage(raw, { body: true })).toEqual({ subject: 'feat: a', body: '- b\n- c' });
  });
});

describe('formatCommitMessage', () => {
  it('should join subject and body with a blank line', () => {
    expect(formatCommitMessage({ subject: 'feat: a', body: '- b' })).toBe('feat: a\n\n- b');
  });

  it('should return just the subject when there is no body', () => {
    expect(formatCommitMessage({ subject: 'feat: a', body: '' })).toBe('feat: a');
  });
});

describe('cleanCommitMessage', () => {
  it('should produce a message ready for git commit -m', () => {
    expect(cleanCommitMessage('```\n"feat: a"\n\n- b\n```', { body: true })).toBe('feat: a\n\n- b');
    expect(cleanCommitMessage('```\n"feat: a"\n\n- b\n```')).toBe('feat: a');
  });
});

describe('parseBranchSuggestions', () => {
  it('should return clean names one per line', () => {
    expect(parseBranchSuggestions('feat/login\nfix/typo\ndocs/readme')).toEqual([
      'feat/login',
      'fix/typo',
      'docs/readme',
    ]);
  });

  it('should strip numbering, bullets, backticks and trailing punctuation', () => {
    const raw = '1. `feat/login`\n2) fix/typo.\n- docs/readme,\n* chore/deps;\n• test/unit';

    expect(parseBranchSuggestions(raw, 5)).toEqual([
      'feat/login',
      'fix/typo',
      'docs/readme',
      'chore/deps',
      'test/unit',
    ]);
  });

  it('should strip a code fence', () => {
    expect(parseBranchSuggestions('```\nfeat/a\nfix/b\n```')).toEqual(['feat/a', 'fix/b']);
  });

  it('should lower-case names', () => {
    expect(parseBranchSuggestions('Feat/Add-Login')).toEqual(['feat/add-login']);
  });

  it('should drop lines that are not branch names', () => {
    const raw = 'Here are three suggestions:\nfeat/login\n\nfix/typo\nThese follow the convention.';

    expect(parseBranchSuggestions(raw)).toEqual(['feat/login', 'fix/typo']);
  });

  it('should drop duplicates', () => {
    expect(parseBranchSuggestions('feat/a\nfeat/a\nfix/b')).toEqual(['feat/a', 'fix/b']);
  });

  it('should respect the limit', () => {
    expect(parseBranchSuggestions('a/b\nc/d\ne/f\ng/h')).toEqual(['a/b', 'c/d', 'e/f']);
  });

  it('should return nothing for empty or unusable output', () => {
    expect(parseBranchSuggestions('')).toEqual([]);
    expect(parseBranchSuggestions('I cannot suggest names for this diff.')).toEqual([]);
  });
});

describe('VALID_BRANCH_NAME', () => {
  it.each(['feat/login', 'fix/issue-123', 'release/1.2.0', 'a'])('should accept %p', (name) => {
    expect(VALID_BRANCH_NAME.test(name)).toBe(true);
  });

  it.each(['Feat/Login', 'feat/login/', '/feat', 'feat login', 'feat/lögin', ''])(
    'should reject %p',
    (name) => {
      expect(VALID_BRANCH_NAME.test(name)).toBe(false);
    }
  );
});
