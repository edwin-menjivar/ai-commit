/**
 * Tests for Formatter Module
 */

import * as readline from 'readline';
import * as fs from 'fs';
import { spawnSync } from 'child_process';
import * as gitModule from '../lib/git';
import {
  confirmCommitMessage,
  confirmPRDescription,
  displayCodeReview,
  confirmChangelog,
  selectBranchName,
} from '../lib/formatter';

jest.mock('child_process');
const mockSpawnSync = spawnSync as jest.MockedFunction<typeof spawnSync>;

// Mock readline
jest.mock('readline');
const mockReadline = readline as jest.Mocked<typeof readline>;

// Mock fs
jest.mock('fs');
const mockFs = fs as jest.Mocked<typeof fs>;

// Mock git so the output directory is deterministic
jest.mock('../lib/git');
const mockGit = gitModule as jest.Mocked<typeof gitModule>;

// Generated files live in .git/ai-commit, not the working tree
const GIT_DIR = '/repo/.git';
const OUT_DIR = `${GIT_DIR}/ai-commit`;

// Mock console methods
const mockConsoleLog = jest.spyOn(console, 'log').mockImplementation();
const mockConsoleError = jest.spyOn(console, 'error').mockImplementation();

describe('Formatter Module', () => {
  let mockRlInterface: {
    question: jest.MockedFunction<any>;
    close: jest.MockedFunction<any>;
    on: jest.MockedFunction<any>;
  };

  beforeEach(() => {
    mockRlInterface = {
      question: jest.fn(),
      close: jest.fn(),
      on: jest.fn(),
    };

    mockReadline.createInterface.mockReturnValue(mockRlInterface as any);

    mockGit.getGitDir.mockReturnValue(GIT_DIR);

    // Mock process.cwd()
    jest.spyOn(process, 'cwd').mockReturnValue('/current/directory');
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('confirmCommitMessage', () => {
    it('should accept message when user types "y"', async () => {
      const testMessage = 'feat: add new feature';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('y');
        }
      );

      const result = await confirmCommitMessage(testMessage);

      expect(mockConsoleLog).toHaveBeenCalledWith(`\n🤖 Generated commit message:`);
      expect(mockConsoleLog).toHaveBeenCalledWith(`   "${testMessage}"`);
      expect(result).toBe(testMessage);
      expect(mockRlInterface.close).toHaveBeenCalled();
    });

    it('should accept message when user types "yes"', async () => {
      const testMessage = 'fix: resolve bug';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('yes');
        }
      );

      const result = await confirmCommitMessage(testMessage);

      expect(result).toBe(testMessage);
    });

    it('should accept message when user presses enter (empty input)', async () => {
      const testMessage = 'docs: update readme';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('');
        }
      );

      const result = await confirmCommitMessage(testMessage);

      expect(result).toBe(testMessage);
    });

    it('should prompt for new message when user types "n"', async () => {
      const testMessage = 'original message';
      const newMessage = 'custom message';

      mockRlInterface.question
        .mockImplementationOnce((_prompt: string, callback: (answer: string) => void) => {
          callback('n');
        })
        .mockImplementationOnce((_prompt: string, callback: (answer: string) => void) => {
          callback(newMessage);
        });

      const result = await confirmCommitMessage(testMessage);

      expect(mockConsoleLog).toHaveBeenCalledWith('Please provide your commit message:');
      expect(result).toBe(newMessage);
    });

    it('should prompt for new message when user types "no"', async () => {
      const testMessage = 'original message';
      const newMessage = 'different message';

      mockRlInterface.question
        .mockImplementationOnce((_prompt: string, callback: (answer: string) => void) => {
          callback('no');
        })
        .mockImplementationOnce((_prompt: string, callback: (answer: string) => void) => {
          callback(newMessage);
        });

      const result = await confirmCommitMessage(testMessage);

      expect(result).toBe(newMessage);
    });

    it('should re-prompt instead of committing an unrecognised answer', async () => {
      // "no thanks" used to be taken as the commit message itself.
      const testMessage = 'original message';

      mockRlInterface.question
        .mockImplementationOnce((_prompt: string, callback: (answer: string) => void) => {
          callback('no thanks');
        })
        .mockImplementationOnce((_prompt: string, callback: (answer: string) => void) => {
          callback('y');
        });

      const result = await confirmCommitMessage(testMessage);

      expect(mockConsoleLog).toHaveBeenCalledWith('Please answer y, n or q.');
      expect(result).toBe(testMessage);
    });

    it('should give up after repeated invalid answers rather than loop', async () => {
      mockRlInterface.question.mockImplementation((_prompt: string, callback: (answer: string) => void) => {
        callback('what?');
      });

      const result = await confirmCommitMessage('original message');

      expect(result).toBeNull();
    });

    it.each(['q', 'quit'])('should cancel the commit when the user types %p', async (answer) => {
      mockRlInterface.question.mockImplementationOnce((_prompt: string, callback: (a: string) => void) => {
        callback(answer);
      });

      const result = await confirmCommitMessage('original message');

      expect(result).toBeNull();
      expect(mockConsoleLog).toHaveBeenCalledWith('Commit cancelled.');
    });

    it('should cancel rather than reuse a message the user rejected', async () => {
      const testMessage = 'original message';

      mockRlInterface.question
        .mockImplementationOnce((_prompt: string, callback: (answer: string) => void) => {
          callback('n');
        })
        .mockImplementationOnce((_prompt: string, callback: (answer: string) => void) => {
          callback('');
        });

      const result = await confirmCommitMessage(testMessage);

      expect(result).toBeNull();
      expect(mockConsoleLog).toHaveBeenCalledWith('No message provided. Commit cancelled.');
    });
  });

  describe('confirmPRDescription', () => {
    it('should save PR description when user types "y"', async () => {
      const description = '# Feature\n\nAdded new functionality';
      const branchName = 'feature/new-feature';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('y');
        }
      );

      await confirmPRDescription(description, branchName);

      expect(mockConsoleLog).toHaveBeenCalledWith(`\n🤖 Generated PR description for branch: ${branchName}`);
      expect(mockConsoleLog).toHaveBeenCalledWith('='.repeat(60));
      expect(mockConsoleLog).toHaveBeenCalledWith(description);
      expect(mockFs.writeFileSync).toHaveBeenCalledWith(
        `${OUT_DIR}/pr-description-feature-new-feature.md`,
        description
      );
      expect(mockConsoleLog).toHaveBeenCalledWith(
        `✅ PR description saved to: ${OUT_DIR}/pr-description-feature-new-feature.md`
      );
    });

    it('should save PR description when user types "yes"', async () => {
      const description = 'PR content';
      const branchName = 'feature/test';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('yes');
        }
      );

      await confirmPRDescription(description, branchName);

      expect(mockFs.writeFileSync).toHaveBeenCalled();
    });

    it('should save PR description when user presses enter', async () => {
      const description = 'PR content';
      const branchName = 'feature/test';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('');
        }
      );

      await confirmPRDescription(description, branchName);

      expect(mockFs.writeFileSync).toHaveBeenCalled();
    });

    it('should create edit file when user types "edit"', async () => {
      const description = 'PR content';
      const branchName = 'feature/test';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('edit');
        }
      );

      await confirmPRDescription(description, branchName);

      expect(mockFs.writeFileSync).toHaveBeenCalledWith(
        `${OUT_DIR}/pr-description-feature-test.md`,
        description
      );
      expect(mockConsoleLog).toHaveBeenCalledWith(
        `✅ PR description saved to: ${OUT_DIR}/pr-description-feature-test.md`
      );
      expect(mockConsoleLog).toHaveBeenCalledWith(expect.stringContaining('No editor configured'));
    });

    it('should open the saved file in the configured editor when user types "e"', async () => {
      mockGit.getEditor.mockReturnValue('code --wait');
      mockSpawnSync.mockReturnValue({ status: 0 } as any);

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('e');
        }
      );

      await confirmPRDescription('PR content', 'feature/test');

      expect(mockSpawnSync).toHaveBeenCalledWith(
        `code --wait '${OUT_DIR}/pr-description-feature-test.md'`,
        expect.objectContaining({ shell: true, stdio: 'inherit' })
      );
    });

    it('should report an editor that fails to start', async () => {
      mockGit.getEditor.mockReturnValue('vim');
      mockSpawnSync.mockReturnValue({ status: null, error: new Error('spawn vim ENOENT') } as any);

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('edit');
        }
      );

      await confirmPRDescription('PR content', 'feature/test');

      expect(mockConsoleError).toHaveBeenCalledWith(expect.stringContaining('spawn vim ENOENT'));
    });

    it('should not save when stdin closes before an answer', async () => {
      mockRlInterface.on.mockImplementationOnce((event: string, handler: () => void) => {
        if (event === 'close') handler();
      });

      await confirmPRDescription('PR content', 'feature/test');

      expect(mockFs.writeFileSync).not.toHaveBeenCalled();
      expect(mockConsoleLog).toHaveBeenCalledWith('No input available. PR description not saved.');
    });

    it('should not save when user types "n"', async () => {
      const description = 'PR content';
      const branchName = 'feature/test';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('n');
        }
      );

      await confirmPRDescription(description, branchName);

      expect(mockFs.writeFileSync).not.toHaveBeenCalled();
      expect(mockConsoleLog).toHaveBeenCalledWith('PR description not saved.');
    });

    it('should handle file write errors', async () => {
      const description = 'PR content';
      const branchName = 'feature/test';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('y');
        }
      );

      mockFs.writeFileSync.mockImplementationOnce(() => {
        throw new Error('Permission denied');
      });

      await confirmPRDescription(description, branchName);

      expect(mockConsoleError).toHaveBeenCalledWith('❌ Failed to save PR description: Permission denied');
    });

    it('should sanitize branch name for filename', async () => {
      const description = 'PR content';
      const branchName = 'feature/test-branch/with-slashes';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('y');
        }
      );

      await confirmPRDescription(description, branchName);

      expect(mockFs.writeFileSync).toHaveBeenCalledWith(
        `${OUT_DIR}/pr-description-feature-test-branch-with-slashes.md`,
        description
      );
    });
  });

  describe('displayCodeReview', () => {
    it('should display code review and save when user types "y"', async () => {
      const review = '## Code Review\n\nLooks good!';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('y');
        }
      );

      // Mock date for consistent filename
      const mockDate = new Date('2023-01-01T12:00:00.000Z');
      jest.spyOn(global, 'Date').mockImplementation(() => mockDate as any);

      await displayCodeReview(review);

      expect(mockConsoleLog).toHaveBeenCalledWith('\n🔍 AI Code Review Results:');
      expect(mockConsoleLog).toHaveBeenCalledWith('='.repeat(60));
      expect(mockConsoleLog).toHaveBeenCalledWith(review);
      expect(mockFs.writeFileSync).toHaveBeenCalledWith(
        `${OUT_DIR}/code-review-2023-01-01T12-00-00-000Z.md`,
        review
      );
      expect(mockConsoleLog).toHaveBeenCalledWith(
        `✅ Code review saved to: ${OUT_DIR}/code-review-2023-01-01T12-00-00-000Z.md`
      );
    });

    it('should display code review and save when user types "yes"', async () => {
      const review = 'Review content';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('yes');
        }
      );

      await displayCodeReview(review);

      expect(mockFs.writeFileSync).toHaveBeenCalled();
    });

    it('should not save when user types "n"', async () => {
      const review = 'Review content';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('n');
        }
      );

      await displayCodeReview(review);

      expect(mockFs.writeFileSync).not.toHaveBeenCalled();
      expect(mockConsoleLog).toHaveBeenCalledWith('Review not saved.');
    });

    it('should handle file write errors for code review', async () => {
      const review = 'Review content';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('y');
        }
      );

      mockFs.writeFileSync.mockImplementationOnce(() => {
        throw new Error('Disk full');
      });

      await displayCodeReview(review);

      expect(mockConsoleError).toHaveBeenCalledWith('❌ Failed to save Code review: Disk full');
    });

    it('should generate unique timestamps for review filenames', async () => {
      const review = 'Review content';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('y');
        }
      );

      await displayCodeReview(review);

      // Check that the filename follows the expected pattern
      expect(mockFs.writeFileSync).toHaveBeenCalledWith(
        expect.stringMatching(
          /\/repo\/\.git\/ai-commit\/code-review-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.md$/
        ),
        review
      );
    });
  });

  describe('Readline interface management', () => {
    it('should create and close readline interface properly', async () => {
      const testMessage = 'test message';

      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('y');
        }
      );

      await confirmCommitMessage(testMessage);

      expect(mockReadline.createInterface).toHaveBeenCalledWith({
        input: process.stdin,
        output: process.stdout,
      });
      expect(mockRlInterface.close).toHaveBeenCalled();
    });

    it('should handle multiple readline interfaces for complex flows', async () => {
      const testMessage = 'test message';

      // First interface for initial question
      mockRlInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('n');
        }
      );

      // Second interface for new message
      const secondInterface = {
        question: jest.fn(),
        close: jest.fn(),
      };

      mockReadline.createInterface
        .mockReturnValueOnce(mockRlInterface as any)
        .mockReturnValueOnce(secondInterface as any);

      secondInterface.question.mockImplementationOnce(
        (_prompt: string, callback: (answer: string) => void) => {
          callback('new message');
        }
      );

      const result = await confirmCommitMessage(testMessage);

      expect(mockReadline.createInterface).toHaveBeenCalledTimes(2);
      expect(mockRlInterface.close).toHaveBeenCalled();
      expect(secondInterface.close).toHaveBeenCalled();
      expect(result).toBe('new message');
    });
  });
});

describe('confirmCommitMessage with regenerate', () => {
  let question: jest.Mock;

  const answers = (...replies: string[]) => {
    for (const reply of replies) {
      question.mockImplementationOnce((_prompt: string, callback: (answer: string) => void) =>
        callback(reply)
      );
    }
  };

  beforeEach(() => {
    question = jest.fn();
    mockReadline.createInterface.mockReturnValue({ question, close: jest.fn(), on: jest.fn() } as any);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should offer [r]egenerate only when a callback is supplied', async () => {
    answers('y');
    await confirmCommitMessage('feat: a');
    expect(question.mock.calls[0][0]).not.toContain('[r]egenerate');

    answers('y');
    await confirmCommitMessage('feat: a', { regenerate: jest.fn() });
    expect(question.mock.calls[1][0]).toContain('[r]egenerate');
  });

  it('should ask the model again and accept the new message', async () => {
    const regenerate = jest.fn().mockResolvedValue('feat: second try');
    answers('r', 'y');

    const result = await confirmCommitMessage('feat: first try', { regenerate });

    expect(regenerate).toHaveBeenCalledTimes(1);
    expect(mockConsoleLog).toHaveBeenCalledWith('   "feat: second try"');
    expect(result).toBe('feat: second try');
  });

  it('should keep the previous message when regeneration returns nothing', async () => {
    const regenerate = jest.fn().mockResolvedValue('');
    answers('regenerate', '');

    const result = await confirmCommitMessage('feat: keep me', { regenerate });

    expect(result).toBe('feat: keep me');
    expect(mockConsoleLog).toHaveBeenCalledWith(expect.stringContaining('keeping the previous one'));
  });

  it('should treat r as an invalid answer when regeneration is unavailable', async () => {
    answers('r', 'y');

    const result = await confirmCommitMessage('feat: a');

    expect(result).toBe('feat: a');
    expect(mockConsoleLog).toHaveBeenCalledWith('Please answer y, n or q.');
  });

  it('should not count regenerations towards the invalid-answer limit', async () => {
    const regenerate = jest.fn().mockResolvedValue('feat: again');
    answers('r', 'r', 'r', 'r', 'y');

    const result = await confirmCommitMessage('feat: a', { regenerate });

    expect(regenerate).toHaveBeenCalledTimes(4);
    expect(result).toBe('feat: again');
  });
});

describe('confirmCommitMessage with edit', () => {
  let question: jest.Mock;

  const answers = (...replies: string[]) => {
    for (const reply of replies) {
      question.mockImplementationOnce((_prompt: string, callback: (answer: string) => void) =>
        callback(reply)
      );
    }
  };

  beforeEach(() => {
    question = jest.fn();
    mockReadline.createInterface.mockReturnValue({ question, close: jest.fn(), on: jest.fn() } as any);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should offer the edit choice only when a callback is given', async () => {
    answers('y');
    await confirmCommitMessage('feat: a', { edit: jest.fn() });
    expect(question.mock.calls[0][0]).toContain('[e]dit');

    answers('y');
    await confirmCommitMessage('feat: a');
    expect(question.mock.calls[1][0]).not.toContain('[e]dit');
  });

  it.each(['e', 'edit'])(
    'should hand the current message to the editor on %p and return null',
    async (answer) => {
      const edit = jest.fn();
      answers(answer);

      const result = await confirmCommitMessage('feat: a', { edit });

      expect(edit).toHaveBeenCalledWith('feat: a');
      expect(result).toBeNull();
    }
  );

  it('should edit the regenerated message, not the original', async () => {
    const edit = jest.fn();
    const regenerate = jest.fn().mockResolvedValue('feat: b');
    answers('r', 'e');

    await confirmCommitMessage('feat: a', { regenerate, edit });

    expect(edit).toHaveBeenCalledWith('feat: b');
  });

  it('should treat e as invalid when editing is unavailable', async () => {
    answers('e', 'y');

    const result = await confirmCommitMessage('feat: a', { regenerate: jest.fn() });

    expect(result).toBe('feat: a');
    expect(mockConsoleLog).toHaveBeenCalledWith('Please answer y, n, r or q.');
  });

  it('should print a body indented under the subject', async () => {
    answers('y');

    await confirmCommitMessage('feat: a\n\n- first\n- second');

    expect(mockConsoleLog).toHaveBeenCalledWith('   "feat: a"');
    expect(mockConsoleLog).toHaveBeenCalledWith('   - first');
    expect(mockConsoleLog).toHaveBeenCalledWith('   - second');
  });
});

describe('confirmChangelog', () => {
  let question: jest.Mock;
  let on: jest.Mock;

  beforeEach(() => {
    question = jest.fn();
    on = jest.fn();
    mockReadline.createInterface.mockReturnValue({ question, close: jest.fn(), on } as any);
    mockGit.getGitDir.mockReturnValue(GIT_DIR);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it.each(['', 'y', 'yes'])('should save on %p with the range in the filename', async (answer) => {
    question.mockImplementationOnce((_prompt: string, callback: (a: string) => void) => callback(answer));

    await confirmChangelog('## [Unreleased]\n\n- thing', 'v1.0.0..HEAD');

    expect(mockConsoleLog).toHaveBeenCalledWith('\n📋 Generated changelog for v1.0.0..HEAD:');
    expect(mockFs.writeFileSync).toHaveBeenCalledWith(
      `${OUT_DIR}/changelog-v1-0-0--HEAD.md`,
      '## [Unreleased]\n\n- thing\n'
    );
  });

  it('should not save on n', async () => {
    question.mockImplementationOnce((_prompt: string, callback: (a: string) => void) => callback('n'));

    await confirmChangelog('text', 'v1.0.0..HEAD');

    expect(mockFs.writeFileSync).not.toHaveBeenCalled();
    expect(mockConsoleLog).toHaveBeenCalledWith('Changelog not saved.');
  });

  it('should not save when stdin closes', async () => {
    on.mockImplementationOnce((event: string, handler: () => void) => {
      if (event === 'close') handler();
    });

    await confirmChangelog('text', 'v1.0.0..HEAD');

    expect(mockFs.writeFileSync).not.toHaveBeenCalled();
  });
});

describe('selectBranchName', () => {
  let question: jest.Mock;
  let on: jest.Mock;
  const suggestions = ['feat/a', 'fix/b', 'docs/c'];

  beforeEach(() => {
    question = jest.fn();
    on = jest.fn();
    mockReadline.createInterface.mockReturnValue({ question, close: jest.fn(), on } as any);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  const answer = (reply: string) =>
    question.mockImplementationOnce((_prompt: string, callback: (a: string) => void) => callback(reply));

  it('should list the suggestions', async () => {
    answer('1');

    await selectBranchName(suggestions);

    expect(mockConsoleLog).toHaveBeenCalledWith('   1. feat/a');
    expect(mockConsoleLog).toHaveBeenCalledWith('   3. docs/c');
  });

  it('should return the numbered suggestion', async () => {
    answer(' 2 ');

    expect(await selectBranchName(suggestions)).toBe('fix/b');
  });

  it('should return a typed name', async () => {
    answer('chore/custom');

    expect(await selectBranchName(suggestions)).toBe('chore/custom');
  });

  it('should treat an out-of-range number as a typed name', async () => {
    answer('7');

    expect(await selectBranchName(suggestions)).toBe('7');
  });

  it.each(['q', 'Quit', ''])('should cancel on %p', async (reply) => {
    answer(reply);

    expect(await selectBranchName(suggestions)).toBeNull();
    expect(mockConsoleLog).toHaveBeenCalledWith('Branch creation cancelled.');
  });

  it('should cancel when stdin closes', async () => {
    on.mockImplementationOnce((event: string, handler: () => void) => {
      if (event === 'close') handler();
    });

    expect(await selectBranchName(suggestions)).toBeNull();
    expect(mockConsoleLog).toHaveBeenCalledWith('No input available. Branch creation cancelled.');
  });
});

describe('displayCodeReview on closed stdin', () => {
  it('should not save and not hang', async () => {
    const on = jest.fn((event: string, handler: () => void) => {
      if (event === 'close') handler();
    });
    mockReadline.createInterface.mockReturnValue({ question: jest.fn(), close: jest.fn(), on } as any);

    await displayCodeReview('review');

    expect(mockFs.writeFileSync).not.toHaveBeenCalled();
    expect(mockConsoleLog).toHaveBeenCalledWith('Review not saved.');
  });
});
