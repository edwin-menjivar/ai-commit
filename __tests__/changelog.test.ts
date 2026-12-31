/**
 * Tests for Changelog Module
 */

import * as gitModule from '../lib/git';
import * as aiModule from '../lib/ai';
import * as formatterModule from '../lib/formatter';
import { generateChangelog, resolveRange } from '../lib/changelog';

jest.mock('../lib/git');
jest.mock('../lib/ai');
jest.mock('../lib/formatter');

const mockGit = gitModule as jest.Mocked<typeof gitModule>;
const mockAi = aiModule as jest.Mocked<typeof aiModule>;
const mockFormatter = formatterModule as jest.Mocked<typeof formatterModule>;

const mockConsoleLog = jest.spyOn(console, 'log').mockImplementation();
const mockConsoleError = jest.spyOn(console, 'error').mockImplementation();
const mockProcessExit = jest.spyOn(process, 'exit').mockImplementation();
const mockStdoutWrite = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);

const LOG = 'abc1234 feat: add thing\n\ndef5678 fix: broken thing\nLonger explanation.';
const CHANGELOG = '## [Unreleased]\n\n### Added\n\n- Thing\n\n### Fixed\n\n- Broken thing';

describe('Changelog Module', () => {
  beforeEach(() => {
    mockGit.getLatestTag.mockReturnValue('v1.0.0');
    mockGit.revisionExists.mockReturnValue(true);
    mockGit.getCommitLog.mockReturnValue(LOG);
    mockAi.generateChangelog.mockResolvedValue(CHANGELOG);
    mockFormatter.confirmChangelog.mockResolvedValue();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('resolveRange', () => {
    it('should default to the latest tag up to HEAD', () => {
      expect(resolveRange()).toEqual({ range: 'v1.0.0..HEAD', label: 'v1.0.0..HEAD' });
    });

    it('should use the whole history when there is no tag', () => {
      mockGit.getLatestTag.mockReturnValue(null);

      expect(resolveRange()).toEqual({ range: 'HEAD', label: 'all commits up to HEAD' });
    });

    it('should honour explicit from and to', () => {
      expect(resolveRange('v0.9.0', 'v1.0.0')).toEqual({ range: 'v0.9.0..v1.0.0', label: 'v0.9.0..v1.0.0' });
      expect(mockGit.getLatestTag).not.toHaveBeenCalled();
    });

    it('should reject a revision that does not exist', () => {
      mockGit.revisionExists.mockImplementation((ref) => ref !== 'nope');

      expect(() => resolveRange('nope')).toThrow('Unknown revision: nope');
      expect(() => resolveRange(undefined, 'nope')).toThrow('Unknown revision: nope');
    });
  });

  describe('generateChangelog', () => {
    it('should summarise the commits since the latest tag and offer to save', async () => {
      await generateChangelog();

      expect(mockGit.getCommitLog).toHaveBeenCalledWith('v1.0.0..HEAD');
      expect(mockAi.generateChangelog).toHaveBeenCalledWith(LOG, 'v1.0.0..HEAD');
      expect(mockFormatter.confirmChangelog).toHaveBeenCalledWith(CHANGELOG, 'v1.0.0..HEAD');
      expect(mockConsoleLog).toHaveBeenCalledWith('📝 Found 2 commits');
      expect(mockProcessExit).not.toHaveBeenCalled();
    });

    it('should pass an explicit range through', async () => {
      await generateChangelog({ from: 'v0.9.0', to: 'v1.0.0' });

      expect(mockGit.getCommitLog).toHaveBeenCalledWith('v0.9.0..v1.0.0');
    });

    it('should report when the range holds no commits', async () => {
      mockGit.getCommitLog.mockReturnValue('');

      await generateChangelog();

      expect(mockAi.generateChangelog).not.toHaveBeenCalled();
      expect(mockConsoleLog).toHaveBeenCalledWith('❌ No commits found in v1.0.0..HEAD.');
      expect(mockConsoleLog).toHaveBeenCalledWith(expect.stringContaining('--from <ref>'));
      expect(mockProcessExit).not.toHaveBeenCalled();
    });

    it('should not suggest --from when the user already passed it', async () => {
      mockGit.getCommitLog.mockReturnValue('');

      await generateChangelog({ from: 'v0.9.0' });

      expect(mockConsoleLog).not.toHaveBeenCalledWith(expect.stringContaining('--from <ref>'));
    });

    it('should report an unknown revision and exit 1', async () => {
      mockGit.revisionExists.mockReturnValue(false);

      await generateChangelog({ from: 'nope' });

      expect(mockConsoleError).toHaveBeenCalledWith(expect.stringContaining('Unknown revision: nope'));
      expect(mockProcessExit).toHaveBeenCalledWith(1);
    });

    it('should report an API failure and exit 1', async () => {
      mockAi.generateChangelog.mockRejectedValue(new Error('The API rejected the key'));

      await generateChangelog();

      expect(mockConsoleError).toHaveBeenCalledWith(expect.stringContaining('The API rejected the key'));
      expect(mockProcessExit).toHaveBeenCalledWith(1);
    });

    it('should not save when the model returns nothing', async () => {
      mockAi.generateChangelog.mockResolvedValue('');

      await generateChangelog();

      expect(mockFormatter.confirmChangelog).not.toHaveBeenCalled();
      expect(mockConsoleLog).toHaveBeenCalledWith(expect.stringContaining('empty changelog'));
    });

    describe('--print', () => {
      it('should write the changelog to stdout and keep progress on stderr', async () => {
        await generateChangelog({ print: true });

        expect(mockStdoutWrite).toHaveBeenCalledWith(`${CHANGELOG}\n`);
        expect(mockFormatter.confirmChangelog).not.toHaveBeenCalled();
        expect(mockConsoleLog).not.toHaveBeenCalled();
        expect(mockConsoleError).toHaveBeenCalledWith('📝 Found 2 commits');
      });

      it('should exit 1 when there is nothing to print', async () => {
        mockGit.getCommitLog.mockReturnValue('');

        await generateChangelog({ print: true });

        expect(mockStdoutWrite).not.toHaveBeenCalled();
        expect(mockProcessExit).toHaveBeenCalledWith(1);
      });
    });
  });
});
