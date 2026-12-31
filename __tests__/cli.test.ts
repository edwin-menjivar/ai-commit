/**
 * Tests for CLI Entry Point
 *
 * These exercise the functions exported by bin/ai-commit.ts directly, so the
 * shipped argument parsing and command routing are what actually gets covered.
 */

import * as gitModule from '../lib/git';
import * as aiModule from '../lib/ai';
import * as formatterModule from '../lib/formatter';
import * as prModule from '../lib/pr';
import * as reviewModule from '../lib/review';
import * as branchModule from '../lib/branch';
import * as hookModule from '../lib/hook';
import * as changelogModule from '../lib/changelog';
import * as configModule from '../lib/config';
import { parseArgs, runCommit, run, showHelp } from '../bin/ai-commit';

// Mock all dependencies
jest.mock('../lib/git');
jest.mock('../lib/ai');
jest.mock('../lib/formatter');
jest.mock('../lib/pr');
jest.mock('../lib/review');
jest.mock('../lib/branch');
// Keep HOOK_ACTIONS real so parseArgs can validate actions; only the runner is mocked.
jest.mock('../lib/hook', () => ({
  ...jest.requireActual('../lib/hook'),
  runHookCommand: jest.fn(),
}));
jest.mock('../lib/changelog');
jest.mock('../lib/config');

const mockGit = gitModule as jest.Mocked<typeof gitModule>;
const mockAi = aiModule as jest.Mocked<typeof aiModule>;
const mockFormatter = formatterModule as jest.Mocked<typeof formatterModule>;
const mockPr = prModule as jest.Mocked<typeof prModule>;
const mockReview = reviewModule as jest.Mocked<typeof reviewModule>;
const mockBranch = branchModule as jest.Mocked<typeof branchModule>;
const mockHook = hookModule as jest.Mocked<typeof hookModule>;
const mockChangelog = changelogModule as jest.Mocked<typeof changelogModule>;
const mockConfig = configModule as jest.Mocked<typeof configModule>;

const mockConsoleLog = jest.spyOn(console, 'log').mockImplementation();
const mockConsoleError = jest.spyOn(console, 'error').mockImplementation();
const mockProcessExit = jest.spyOn(process, 'exit').mockImplementation();

describe('CLI', () => {
  beforeEach(() => {
    mockGit.isGitRepository.mockReturnValue(true);
    mockGit.getStagedDiff.mockReturnValue('diff --git a/file.js b/file.js\n+test');
    mockAi.generateCommitMessage.mockResolvedValue('feat: add test');
    mockFormatter.confirmCommitMessage.mockResolvedValue('feat: add test');
    mockGit.commitChanges.mockImplementation(() => {});
    mockPr.generatePRDescription.mockResolvedValue();
    mockReview.performCodeReview.mockResolvedValue();
    mockBranch.suggestBranchName.mockResolvedValue();
    mockChangelog.generateChangelog.mockResolvedValue();
    mockConfig.describeConfig.mockReturnValue('OPENAI_MODEL gpt-4o-mini default');
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('parseArgs', () => {
    it('should default to the commit command', () => {
      expect(parseArgs([])).toEqual({
        command: 'commit',
        model: undefined,
        print: false,
        yes: false,
        all: false,
        edit: false,
        hookAction: undefined,
        showVersion: false,
      });
    });

    it.each(['commit', 'pr', 'review', 'branch', 'changelog', 'config', 'help'])(
      'should parse the %s command',
      (cmd) => {
        expect(parseArgs([cmd]).command).toBe(cmd);
      }
    );

    it.each(['--help', '-h'])('should treat %s as the help command', (flag) => {
      expect(parseArgs([flag]).command).toBe('help');
    });

    it.each(['--version', '-v'])('should parse %s', (flag) => {
      expect(parseArgs([flag]).showVersion).toBe(true);
    });

    it('should parse --model with its value', () => {
      expect(parseArgs(['--model', 'gpt-4'])).toMatchObject({
        command: 'commit',
        model: 'gpt-4',
        print: false,
        yes: false,
      });
    });

    it.each(['--print', '-p'])('should parse %s', (flag) => {
      const result = parseArgs([flag]);

      expect(result.print).toBe(true);
      expect(result.command).toBe('commit');
      expect(result.error).toBeUndefined();
    });

    it('should accept --print together with the explicit commit command and a model', () => {
      const result = parseArgs(['commit', '--print', '--model', 'gpt-4o']);

      expect(result).toMatchObject({ command: 'commit', model: 'gpt-4o', print: true });
      expect(result.error).toBeUndefined();
    });

    it.each(['pr', 'review', 'branch'])('should accept --print with the %s command', (cmd) => {
      const result = parseArgs([cmd, '--print']);

      expect(result.command).toBe(cmd);
      expect(result.print).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it('should reject --print with the help command', () => {
      expect(parseArgs(['help', '--print']).error).toBe('--print does not apply to the help command');
    });

    it('should reject --print with the hook command', () => {
      expect(parseArgs(['hook', 'install', '--print']).error).toBe(
        '--print does not apply to the hook command'
      );
    });

    it.each(['--yes', '-y'])('should parse %s', (flag) => {
      const result = parseArgs([flag]);

      expect(result.yes).toBe(true);
      expect(result.command).toBe('commit');
      expect(result.error).toBeUndefined();
    });

    it.each(['pr', 'review', 'branch'])('should reject --yes with the %s command', (cmd) => {
      expect(parseArgs([cmd, '--yes']).error).toBe('--yes only applies to the commit command');
    });

    it('should reject --yes combined with --print', () => {
      expect(parseArgs(['--yes', '--print']).error).toMatch(/cannot be combined/);
    });

    it.each(['install', 'uninstall', 'show'])('should parse hook %s', (action) => {
      const result = parseArgs(['hook', action]);

      expect(result.command).toBe('hook');
      expect(result.hookAction).toBe(action);
      expect(result.error).toBeUndefined();
    });

    it('should require an action for hook', () => {
      expect(parseArgs(['hook']).error).toBe('hook requires an action: install, uninstall, show');
    });

    it('should reject an unknown hook action', () => {
      expect(parseArgs(['hook', 'frobnicate']).error).toBe('Unknown argument: frobnicate');
    });

    it('should not treat a hook action as valid for other commands', () => {
      expect(parseArgs(['commit', 'install']).error).toBe('Unknown argument: install');
    });

    it('should parse a command combined with --model', () => {
      const result = parseArgs(['pr', '--model', 'gpt-4']);

      expect(result.command).toBe('pr');
      expect(result.model).toBe('gpt-4');
    });

    it('should accept --model before the command', () => {
      const result = parseArgs(['--model', 'gpt-4', 'review']);

      expect(result.command).toBe('review');
      expect(result.model).toBe('gpt-4');
    });

    it('should error when --model has no value', () => {
      expect(parseArgs(['--model']).error).toMatch(/requires a model name/);
    });

    it('should error when --model is followed by another flag', () => {
      // Otherwise `--model --version` would silently use "--version" as the model.
      expect(parseArgs(['--model', '--version']).error).toMatch(/requires a model name/);
    });

    it('should error on an unknown argument', () => {
      expect(parseArgs(['frobnicate']).error).toBe('Unknown argument: frobnicate');
    });

    it('should error on an unknown flag', () => {
      expect(parseArgs(['--nope']).error).toBe('Unknown argument: --nope');
    });

    it('should error on a second command', () => {
      expect(parseArgs(['pr', 'review']).error).toBe('Unknown argument: review');
    });
  });

  describe('showHelp', () => {
    it('should list every command', () => {
      showHelp();

      const output = mockConsoleLog.mock.calls[0][0];
      expect(output).toContain('commit');
      expect(output).toContain('pr');
      expect(output).toContain('review');
      expect(output).toContain('branch');
      expect(output).toContain('help');
    });

    it('should document the options', () => {
      showHelp();

      const output = mockConsoleLog.mock.calls[0][0];
      expect(output).toContain('--model');
      expect(output).toContain('--print');
      expect(output).toContain('--yes');
      expect(output).toContain('hook');
      expect(output).toContain('--version');
    });
  });

  describe('parseArgs: commit flags', () => {
    it.each(['--all', '-a'])('should parse %s', (flag) => {
      expect(parseArgs([flag])).toMatchObject({ command: 'commit', all: true });
    });

    it.each(['--edit', '-e'])('should parse %s', (flag) => {
      expect(parseArgs([flag])).toMatchObject({ command: 'commit', edit: true });
    });

    it('should parse --body and --no-body', () => {
      expect(parseArgs(['--body']).body).toBe(true);
      expect(parseArgs(['--no-body']).body).toBe(false);
      expect(parseArgs([]).body).toBeUndefined();
    });

    it('should let the last of --body/--no-body win', () => {
      expect(parseArgs(['--body', '--no-body']).body).toBe(false);
    });

    it('should combine --all with --yes', () => {
      expect(parseArgs(['-a', '-y'])).toMatchObject({ all: true, yes: true });
      expect(parseArgs(['-a', '-y']).error).toBeUndefined();
    });

    it.each(['--all', '--edit', '--body', '--no-body'])('should reject %s with the pr command', (flag) => {
      expect(parseArgs(['pr', flag]).error).toMatch(/only appl(y|ies) to the commit command/);
    });

    it('should reject --yes with --edit', () => {
      expect(parseArgs(['--yes', '--edit']).error).toBe(
        '--edit and --yes cannot be combined: pick one way to confirm the message'
      );
    });

    it('should reject --edit with --print', () => {
      expect(parseArgs(['--edit', '--print']).error).toBe(
        '--edit and --print cannot be combined: --print never commits'
      );
    });
  });

  describe('parseArgs: changelog flags', () => {
    it('should parse --from and --to', () => {
      expect(parseArgs(['changelog', '--from', 'v1.0.0', '--to', 'v1.1.0'])).toMatchObject({
        command: 'changelog',
        from: 'v1.0.0',
        to: 'v1.1.0',
      });
    });

    it('should accept --print with changelog', () => {
      const result = parseArgs(['changelog', '--print']);

      expect(result.print).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it('should require a value for --from', () => {
      expect(parseArgs(['changelog', '--from']).error).toMatch(/--from requires a git ref/);
      expect(parseArgs(['changelog', '--from', '--print']).error).toMatch(/--from requires a git ref/);
    });

    it('should reject --from and --to with other commands', () => {
      expect(parseArgs(['--from', 'v1']).error).toBe('--from and --to only apply to the changelog command');
      expect(parseArgs(['pr', '--to', 'HEAD']).error).toBe(
        '--from and --to only apply to the changelog command'
      );
    });
  });

  describe('parseArgs: config command', () => {
    it('should reject --print with config', () => {
      expect(parseArgs(['config', '--print']).error).toBe('--print does not apply to the config command');
    });
  });

  describe('runCommit', () => {
    it('should generate a message and commit it', async () => {
      await runCommit();

      expect(mockGit.getStagedDiff).toHaveBeenCalled();
      expect(mockAi.generateCommitMessage).toHaveBeenCalledWith('diff --git a/file.js b/file.js\n+test');
      expect(mockFormatter.confirmCommitMessage).toHaveBeenCalledWith(
        'feat: add test',
        expect.objectContaining({ regenerate: expect.any(Function) })
      );
      expect(mockGit.commitChanges).toHaveBeenCalledWith('feat: add test');
    });

    it('should offer a regenerate callback that asks the model again with the same diff', async () => {
      mockAi.generateCommitMessage.mockResolvedValueOnce('feat: first').mockResolvedValueOnce('feat: second');

      await runCommit();

      const { regenerate } = mockFormatter.confirmCommitMessage.mock.calls[0][1] as {
        regenerate: () => Promise<string>;
      };
      await expect(regenerate()).resolves.toBe('feat: second');
      expect(mockAi.generateCommitMessage).toHaveBeenCalledTimes(2);
      expect(mockAi.generateCommitMessage).toHaveBeenLastCalledWith('diff --git a/file.js b/file.js\n+test');
    });

    it('should offer an edit callback that hands the message to the editor', async () => {
      await runCommit();

      const { edit } = mockFormatter.confirmCommitMessage.mock.calls[0][1] as { edit: (m: string) => void };
      edit('feat: tweaked');

      expect(mockGit.commitChanges).toHaveBeenCalledWith('feat: tweaked', { edit: true });
    });

    describe('with --all', () => {
      it('should stage tracked changes before reading the diff', async () => {
        await runCommit({ all: true });

        expect(mockGit.stageTrackedChanges).toHaveBeenCalled();
        const stageOrder = mockGit.stageTrackedChanges.mock.invocationCallOrder[0];
        const diffOrder = mockGit.getStagedDiff.mock.invocationCallOrder[0];
        expect(stageOrder).toBeLessThan(diffOrder);
      });

      it('should not stage anything without the flag', async () => {
        await runCommit();

        expect(mockGit.stageTrackedChanges).not.toHaveBeenCalled();
      });
    });

    describe('with --edit', () => {
      it('should open the editor with the generated message instead of prompting', async () => {
        await runCommit({ edit: true });

        expect(mockFormatter.confirmCommitMessage).not.toHaveBeenCalled();
        expect(mockGit.commitChanges).toHaveBeenCalledWith('feat: add test', { edit: true });
      });
    });

    it('should show only the subject line when committing a message with a body via --yes', async () => {
      mockAi.generateCommitMessage.mockResolvedValue('feat: add test\n\n- details');

      await runCommit({ yes: true });

      expect(mockConsoleLog).toHaveBeenCalledWith('🤖 Committing with message: "feat: add test"');
      expect(mockGit.commitChanges).toHaveBeenCalledWith('feat: add test\n\n- details');
    });

    describe('with --yes', () => {
      it('should commit the generated message without prompting', async () => {
        await runCommit({ yes: true });

        expect(mockFormatter.confirmCommitMessage).not.toHaveBeenCalled();
        expect(mockGit.commitChanges).toHaveBeenCalledWith('feat: add test');
        expect(mockConsoleLog).toHaveBeenCalledWith(expect.stringContaining('feat: add test'));
      });

      it('should not commit when the model returns an empty message', async () => {
        mockAi.generateCommitMessage.mockResolvedValue('');

        await runCommit({ yes: true });

        expect(mockGit.commitChanges).not.toHaveBeenCalled();
        expect(mockProcessExit).toHaveBeenCalledWith(1);
      });
    });

    it('should commit the message the user edited, not the generated one', async () => {
      mockFormatter.confirmCommitMessage.mockResolvedValue('fix: corrected by hand');

      await runCommit();

      expect(mockGit.commitChanges).toHaveBeenCalledWith('fix: corrected by hand');
    });

    it('should exit without committing when nothing is staged', async () => {
      mockGit.getStagedDiff.mockReturnValue('');

      await runCommit();

      expect(mockConsoleLog).toHaveBeenCalledWith('No staged changes detected.');
      expect(mockProcessExit).toHaveBeenCalledWith(0);
      expect(mockAi.generateCommitMessage).not.toHaveBeenCalled();
    });

    it('should treat a whitespace-only diff as no changes', async () => {
      mockGit.getStagedDiff.mockReturnValue('   \n  ');

      await runCommit();

      expect(mockProcessExit).toHaveBeenCalledWith(0);
      expect(mockAi.generateCommitMessage).not.toHaveBeenCalled();
    });

    it('should not commit when the model returns an empty message', async () => {
      mockAi.generateCommitMessage.mockResolvedValue('');

      await runCommit();

      expect(mockGit.commitChanges).not.toHaveBeenCalled();
      expect(mockProcessExit).toHaveBeenCalledWith(1);
    });

    describe('with --print', () => {
      const mockStdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);

      afterAll(() => {
        mockStdout.mockRestore();
      });

      it('should write the message to stdout without prompting or committing', async () => {
        await runCommit({ print: true });

        expect(mockStdout).toHaveBeenCalledWith('feat: add test\n');
        expect(mockFormatter.confirmCommitMessage).not.toHaveBeenCalled();
        expect(mockGit.commitChanges).not.toHaveBeenCalled();
        expect(mockProcessExit).not.toHaveBeenCalled();
      });

      it('should keep stdout clean and exit 1 when nothing is staged', async () => {
        mockGit.getStagedDiff.mockReturnValue('');

        await runCommit({ print: true });

        expect(mockStdout).not.toHaveBeenCalled();
        expect(mockConsoleLog).not.toHaveBeenCalled();
        expect(mockConsoleError).toHaveBeenCalledWith('No staged changes detected.');
        expect(mockProcessExit).toHaveBeenCalledWith(1);
      });

      it('should exit 1 when the model returns an empty message', async () => {
        mockAi.generateCommitMessage.mockResolvedValue('');

        await runCommit({ print: true });

        expect(mockStdout).not.toHaveBeenCalled();
        expect(mockProcessExit).toHaveBeenCalledWith(1);
      });
    });

    it('should report a readable message when the API call fails', async () => {
      mockAi.generateCommitMessage.mockRejectedValue(new Error('API key invalid'));

      await runCommit();

      expect(mockConsoleError).toHaveBeenCalledWith('❌ API key invalid');
      expect(mockProcessExit).toHaveBeenCalledWith(1);
    });

    it('should not commit when the user declines', async () => {
      mockFormatter.confirmCommitMessage.mockResolvedValue(null);

      await runCommit();

      expect(mockGit.commitChanges).not.toHaveBeenCalled();
    });

    it('should report a readable message when the commit itself fails', async () => {
      mockGit.commitChanges.mockImplementation(() => {
        throw new Error('nothing to commit');
      });

      await runCommit();

      expect(mockConsoleError).toHaveBeenCalledWith('❌ nothing to commit');
      expect(mockProcessExit).toHaveBeenCalledWith(1);
    });
  });

  describe('run', () => {
    it('should route commit to the commit flow', async () => {
      await run('commit');

      expect(mockGit.commitChanges).toHaveBeenCalled();
    });

    it('should pass print mode through to the commit flow', async () => {
      const mockStdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);

      await run('commit', { print: true });

      expect(mockStdout).toHaveBeenCalledWith('feat: add test\n');
      expect(mockGit.commitChanges).not.toHaveBeenCalled();
      mockStdout.mockRestore();
    });

    it('should route pr to the PR generator', async () => {
      await run('pr');

      expect(mockPr.generatePRDescription).toHaveBeenCalledWith({ print: undefined });
      expect(mockGit.commitChanges).not.toHaveBeenCalled();
    });

    it.each([
      ['pr', () => mockPr.generatePRDescription],
      ['review', () => mockReview.performCodeReview],
      ['branch', () => mockBranch.suggestBranchName],
    ] as const)('should pass print mode through to %s', async (command, getMock) => {
      await run(command, { print: true });

      expect(getMock()).toHaveBeenCalledWith({ print: true });
    });

    it('should route changelog with its range', async () => {
      await run('changelog', { print: true, from: 'v1.0.0', to: 'HEAD' });

      expect(mockChangelog.generateChangelog).toHaveBeenCalledWith({
        print: true,
        from: 'v1.0.0',
        to: 'HEAD',
      });
    });

    it('should refuse to run changelog outside a git repository', async () => {
      mockGit.isGitRepository.mockReturnValue(false);

      await run('changelog');

      expect(mockChangelog.generateChangelog).not.toHaveBeenCalled();
      expect(mockProcessExit).toHaveBeenCalledWith(1);
    });

    it('should print the configuration report for config', async () => {
      await run('config');

      expect(mockConfig.describeConfig).toHaveBeenCalled();
      expect(mockConsoleLog).toHaveBeenCalledWith('OPENAI_MODEL gpt-4o-mini default');
    });

    it('should show the configuration outside a git repository', async () => {
      mockGit.isGitRepository.mockReturnValue(false);

      await run('config');

      expect(mockConfig.describeConfig).toHaveBeenCalled();
      expect(mockProcessExit).not.toHaveBeenCalled();
    });

    it('should route hook to the hook command with its action', async () => {
      await run('hook', { hookAction: 'install' });

      expect(mockHook.runHookCommand).toHaveBeenCalledWith('install');
    });

    it('should refuse to run hook outside a git repository', async () => {
      mockGit.isGitRepository.mockReturnValue(false);

      await run('hook', { hookAction: 'install' });

      expect(mockHook.runHookCommand).not.toHaveBeenCalled();
      expect(mockProcessExit).toHaveBeenCalledWith(1);
    });

    it('should route review to the code reviewer', async () => {
      await run('review');

      expect(mockReview.performCodeReview).toHaveBeenCalled();
    });

    it('should route branch to the branch suggester', async () => {
      await run('branch');

      expect(mockBranch.suggestBranchName).toHaveBeenCalled();
    });

    it('should route help to the help output', async () => {
      await run('help');

      expect(mockConsoleLog).toHaveBeenCalled();
      expect(mockPr.generatePRDescription).not.toHaveBeenCalled();
    });

    it.each(['commit', 'pr', 'review', 'branch'] as const)(
      'should refuse to run %s outside a git repository',
      async (command) => {
        mockGit.isGitRepository.mockReturnValue(false);

        await run(command);

        expect(mockConsoleError).toHaveBeenCalledWith('❌ Not in a git repository');
        expect(mockProcessExit).toHaveBeenCalledWith(1);
      }
    );

    it('should still show help outside a git repository', async () => {
      mockGit.isGitRepository.mockReturnValue(false);

      await run('help');

      expect(mockConsoleLog).toHaveBeenCalled();
      expect(mockProcessExit).not.toHaveBeenCalled();
    });

    it('should propagate errors from a subcommand', async () => {
      mockPr.generatePRDescription.mockRejectedValue(new Error('boom'));

      await expect(run('pr')).rejects.toThrow('boom');
    });
  });
});
