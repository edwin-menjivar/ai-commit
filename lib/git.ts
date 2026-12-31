/**
 * AI Commit Tool - Git Operations
 *
 * @author Edwin Menjivar
 * @copyright © 2024 Edwin Menjivar
 * @description Handles git operations for retrieving staged changes and committing with messages
 */

import { execFileSync } from 'child_process';
import * as path from 'path';

// Diffs of a whole branch routinely exceed execFile's 1 MB default, which would
// otherwise fail with ENOBUFS on anything but a small change set.
const MAX_BUFFER = 64 * 1024 * 1024;

const BRANCH_CANDIDATES = ['main', 'master', 'develop'];

/**
 * Run git and capture its output.
 *
 * Arguments are passed as an argv array rather than a shell string so that
 * commit messages and branch names containing quotes, backticks or `$(...)`
 * are treated as data instead of shell syntax.
 */
const git = (args: string[]): string =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: MAX_BUFFER });

/** Run git with its output attached to the terminal (for interactive/progress output). */
const gitInherit = (args: string[]): void => {
  execFileSync('git', args, { stdio: 'inherit' });
};

/** True when `ref` resolves to a commit. Exact, unlike matching against `git branch` output. */
const refExists = (ref: string): boolean => {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

export const getStagedDiff = (): string => {
  return git(['diff', '--cached']);
};

/** Stage every change to tracked files, like `git commit -a` does. Untracked files are left alone. */
export const stageTrackedChanges = (): void => {
  gitInherit(['add', '--update']);
};

export interface CommitOptions {
  /** Open the editor with the message pre-filled instead of committing it as is. */
  edit?: boolean;
}

export const commitChanges = (message: string, { edit = false }: CommitOptions = {}): void => {
  gitInherit(edit ? ['commit', '--edit', '-m', message] : ['commit', '-m', message]);
};

/** Absolute path to the top of the working tree, or null outside a repository. */
export const getRepoRoot = (): string | null => {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
};

/** True when `ref` names a commit (a branch, tag, SHA or expression like HEAD~3). */
export const revisionExists = (ref: string): boolean => refExists(ref);

/** The most recent tag reachable from HEAD, or null when the repository has none. */
export const getLatestTag = (): string | null => {
  try {
    return (
      execFileSync('git', ['describe', '--tags', '--abbrev=0'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() || null
    );
  } catch {
    return null;
  }
};

/**
 * Subjects and bodies of the commits in `range` (e.g. `v1.0.0..HEAD`, or a
 * single ref for everything reachable from it), newest first, merges left out.
 * Each commit is separated by a blank line so the model can tell them apart.
 */
export const getCommitLog = (range: string): string => {
  return git(['log', range, '--no-merges', '--pretty=format:%h %s%n%b%n'])
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

export const getCurrentBranch = (): string => {
  return git(['branch', '--show-current']).trim();
};

export const getMainBranch = (): string => {
  try {
    // origin/HEAD records the remote's default branch when the remote advertises it.
    const head = git(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).trim();
    if (head.startsWith('origin/')) {
      return head.slice('origin/'.length);
    }
  } catch {
    // origin/HEAD is often unset on clones that never ran `git remote set-head`.
  }

  // Prefer a remote branch, then fall back to local ones so repositories
  // without a remote still resolve to the branch they actually use.
  for (const candidate of BRANCH_CANDIDATES) {
    if (refExists(`refs/remotes/origin/${candidate}`)) return candidate;
  }
  for (const candidate of BRANCH_CANDIDATES) {
    if (refExists(`refs/heads/${candidate}`)) return candidate;
  }

  return 'main';
};

export const getBranchCommits = (branch?: string): string => {
  const currentBranch = branch || getCurrentBranch();
  const mainBranch = getMainBranch();

  try {
    // Get commits that are in current branch but not in main branch
    return git(['log', `${mainBranch}..${currentBranch}`, '--oneline']);
  } catch {
    // Fallback: get recent commits if branch comparison fails
    return git(['log', '--oneline', '-10']);
  }
};

export const getBranchDiff = (branch?: string): string => {
  const currentBranch = branch || getCurrentBranch();
  const mainBranch = getMainBranch();

  try {
    // Get full diff between main and current branch
    return git(['diff', `${mainBranch}...${currentBranch}`]);
  } catch {
    // Fallback: get recent changes
    return git(['diff', 'HEAD~5..HEAD']);
  }
};

export const isGitRepository = (): boolean => {
  try {
    execFileSync('git', ['rev-parse', '--git-dir'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

export const getUnstagedDiff = (): string => {
  return git(['diff']);
};

export const getAllChangesDiff = (): string => {
  // Get both staged and unstaged changes
  const staged = git(['diff', '--cached']);
  const unstaged = git(['diff']);
  return `${staged}\n${unstaged}`.trim();
};

export const createBranch = (branchName: string): void => {
  gitInherit(['checkout', '-b', branchName]);
};

export const checkoutBranch = (branchName: string): void => {
  gitInherit(['checkout', branchName]);
};

/**
 * Absolute path to the repository's .git directory.
 *
 * Generated output goes in here rather than the working tree: the tool runs in
 * other people's repositories, where we cannot add anything to their
 * .gitignore, and files written to the working tree get picked up by a
 * subsequent `git add .`.
 */
export const getGitDir = (): string => {
  return git(['rev-parse', '--absolute-git-dir']).trim();
};

/**
 * The editor git would use: core.editor, then GIT_EDITOR, VISUAL, EDITOR, then
 * git's own default. May include arguments ("code --wait"). Null if git cannot say.
 */
export const getEditor = (): string | null => {
  try {
    return (
      execFileSync('git', ['var', 'GIT_EDITOR'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() || null
    );
  } catch {
    return null;
  }
};

/** Absolute path to the hooks directory, honouring core.hooksPath and worktrees. */
export const getHooksDir = (): string => {
  return path.resolve(git(['rev-parse', '--git-path', 'hooks']).trim());
};

export const branchExists = (branchName: string): boolean => {
  return refExists(`refs/heads/${branchName}`) || refExists(`refs/remotes/origin/${branchName}`);
};
