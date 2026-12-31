#!/usr/bin/env node

/**
 * AI Commit Tool - Main Entry Point
 *
 * @author Edwin Menjivar
 * @copyright © 2024 Edwin Menjivar
 * @description CLI tool that automatically generates AI-powered commit messages and assists with git workflow
 */

import * as fs from 'fs';
import * as path from 'path';
import { getStagedDiff, commitChanges, isGitRepository, stageTrackedChanges } from '../lib/git';
import { generateCommitMessage } from '../lib/ai';
import { confirmCommitMessage } from '../lib/formatter';
import { generatePRDescription } from '../lib/pr';
import { performCodeReview } from '../lib/review';
import { suggestBranchName } from '../lib/branch';
import { generateChangelog } from '../lib/changelog';
import { HOOK_ACTIONS, HookAction, runHookCommand } from '../lib/hook';
import { describeConfig, setOverrides } from '../lib/config';

/** Resolve package.json from either the compiled output (dist/bin) or the sources (bin). */
const getVersion = (): string => {
  for (const candidate of ['../../package.json', '../package.json']) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, candidate), 'utf8'));
      if (typeof pkg.version === 'string') return pkg.version;
    } catch {
      // Try the next location.
    }
  }
  return 'unknown';
};

const COMMANDS = ['commit', 'pr', 'review', 'branch', 'changelog', 'hook', 'config', 'help'] as const;
type Command = (typeof COMMANDS)[number];

/** Commands whose result is text that --print can send to stdout. */
const PRINTABLE: readonly Command[] = ['commit', 'pr', 'review', 'branch', 'changelog'];

export interface ParsedArgs {
  command: Command;
  model?: string;
  /** Print the generated text to stdout instead of prompting. */
  print: boolean;
  /** Commit the generated message without asking. */
  yes: boolean;
  /** Stage changes to tracked files before generating (like `git commit -a`). */
  all: boolean;
  /** Open the editor with the generated message instead of asking. */
  edit: boolean;
  /** Ask for a commit body (--body) or just a subject (--no-body); undefined leaves it to the config. */
  body?: boolean;
  /** Start of the changelog range. */
  from?: string;
  /** End of the changelog range. */
  to?: string;
  hookAction?: HookAction;
  showVersion: boolean;
  error?: string;
}

/** Flags that take a value, and the commands they apply to. */
const VALUE_FLAGS: Record<string, { key: 'model' | 'from' | 'to'; hint: string }> = {
  '--model': { key: 'model', hint: 'a model name (e.g. --model gpt-4o)' },
  '-m': { key: 'model', hint: 'a model name (e.g. -m gpt-4o)' },
  '--from': { key: 'from', hint: 'a git ref (e.g. --from v1.2.0)' },
  '--to': { key: 'to', hint: 'a git ref (e.g. --to HEAD)' },
};

export const parseArgs = (args: string[]): ParsedArgs => {
  let command: Command = 'commit';
  let commandSeen = false;
  let model: string | undefined;
  let from: string | undefined;
  let to: string | undefined;
  let print = false;
  let yes = false;
  let all = false;
  let edit = false;
  let body: boolean | undefined;
  let hookAction: HookAction | undefined;
  let showVersion = false;

  const result = (error?: string): ParsedArgs => ({
    command,
    model,
    print,
    yes,
    all,
    edit,
    ...(body !== undefined ? { body } : {}),
    ...(from !== undefined ? { from } : {}),
    ...(to !== undefined ? { to } : {}),
    hookAction,
    showVersion,
    ...(error ? { error } : {}),
  });

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg in VALUE_FLAGS) {
      const value = args[i + 1];
      // Without this check a trailing `--model` would be silently ignored.
      if (!value || value.startsWith('-')) {
        return result(`${arg} requires ${VALUE_FLAGS[arg].hint}`);
      }
      if (VALUE_FLAGS[arg].key === 'model') model = value;
      else if (VALUE_FLAGS[arg].key === 'from') from = value;
      else to = value;
      i++;
    } else if (arg === '--print' || arg === '-p') {
      print = true;
    } else if (arg === '--yes' || arg === '-y') {
      yes = true;
    } else if (arg === '--all' || arg === '-a') {
      all = true;
    } else if (arg === '--edit' || arg === '-e') {
      edit = true;
    } else if (arg === '--body') {
      body = true;
    } else if (arg === '--no-body') {
      body = false;
    } else if (arg === '--version' || arg === '-v') {
      showVersion = true;
    } else if (arg === '--help' || arg === '-h') {
      command = 'help';
      commandSeen = true;
    } else if ((COMMANDS as readonly string[]).includes(arg) && !commandSeen) {
      command = arg as Command;
      commandSeen = true;
    } else if (command === 'hook' && !hookAction && (HOOK_ACTIONS as readonly string[]).includes(arg)) {
      hookAction = arg as HookAction;
    } else {
      return result(`Unknown argument: ${arg}`);
    }
  }

  if (command === 'hook' && !hookAction) {
    return result(`hook requires an action: ${HOOK_ACTIONS.join(', ')}`);
  }
  if (print && !PRINTABLE.includes(command)) {
    return result(`--print does not apply to the ${command} command`);
  }
  if (command !== 'commit') {
    if (yes) return result('--yes only applies to the commit command');
    if (all) return result('--all only applies to the commit command');
    if (edit) return result('--edit only applies to the commit command');
    if (body !== undefined) return result('--body and --no-body only apply to the commit command');
  }
  if (command !== 'changelog' && (from !== undefined || to !== undefined)) {
    return result('--from and --to only apply to the changelog command');
  }
  if (yes && print) {
    return result('--yes and --print cannot be combined: --print never commits');
  }
  if (edit && print) {
    return result('--edit and --print cannot be combined: --print never commits');
  }
  if (edit && yes) {
    return result('--edit and --yes cannot be combined: pick one way to confirm the message');
  }

  return result();
};

export const showHelp = () => {
  console.log(`
🤖 AI Git Assistant

Usage:
  ai-commit [command] [options]

Commands:
  commit (default)  Generate a commit message for the staged changes
  pr                Generate a pull request description from the branch's commits
  review            Review the staged changes before committing
  branch            Suggest branch names from the current changes
  changelog         Summarise commits since the last tag as a changelog section
  hook <action>     Manage the prepare-commit-msg hook: install, uninstall, show
  config            Show the effective configuration and where each value comes from
  help              Show this help message

Options:
  -m, --model <model>  Model to use (overrides OPENAI_MODEL)
  -p, --print          Print the generated text to stdout and exit without
                       prompting or committing (for hooks, editors and scripts)
  -y, --yes            Commit the generated message without asking
  -a, --all            Stage changes to tracked files first, like git commit -a
  -e, --edit           Open the editor with the generated message instead of asking
      --body           Ask for a commit body as well as a subject line
      --no-body        Subject line only (overrides AI_COMMIT_BODY)
      --from <ref>     Start of the changelog range (default: the latest tag)
      --to <ref>       End of the changelog range (default: HEAD)
  -v, --version        Print the installed version
  -h, --help           Show this help message

Examples:
  ai-commit                      # Generate commit message (default)
  ai-commit --all --yes          # Stage tracked changes and commit without confirming
  ai-commit --body --edit        # Subject and body, then polish it in your editor
  ai-commit pr                   # Generate PR description
  ai-commit review --print       # Review staged changes, output to stdout
  ai-commit branch               # Suggest branch names from changes
  ai-commit changelog --from v1.2.0
  ai-commit hook install         # Pre-fill git commit messages in this repo
  ai-commit --model gpt-4o       # Use a specific model for this run
  git commit -m "$(ai-commit --print)"

Configuration:
  Set OPENAI_API_KEY (and optionally OPENAI_MODEL, OPENAI_API_BASE) in your
  shell, in ./.env, or in ~/.config/ai-commit/.env. Preferences such as the
  language, commit bodies or extra instructions go in .ai-commit.json at the
  repository root or in ~/.config/ai-commit/config.json. Run "ai-commit config"
  to see what is in effect.
`);
};

/** Report a failure without dumping a raw stack trace at the user. */
const fail = (error: unknown): never => {
  console.error(`❌ ${error instanceof Error ? error.message : error}`);
  process.exit(1);
};

export interface RunOptions {
  print?: boolean;
  yes?: boolean;
  all?: boolean;
  edit?: boolean;
  from?: string;
  to?: string;
  hookAction?: HookAction;
}

export const runCommit = async ({
  print = false,
  yes = false,
  all = false,
  edit = false,
}: RunOptions = {}) => {
  try {
    if (all) {
      stageTrackedChanges();
    }

    const diff = getStagedDiff();

    if (!diff.trim()) {
      // In print mode nothing but the message may go to stdout, and a caller
      // such as a git hook needs a non-zero exit to know there is no message.
      if (print) {
        console.error('No staged changes detected.');
        process.exit(1);
        return;
      }
      console.log('No staged changes detected.');
      process.exit(0);
      return; // Explicit return for testing environments where process.exit is mocked
    }

    const aiMessage = await generateCommitMessage(diff);

    if (!aiMessage) {
      console.error('❌ The model returned an empty commit message. Try again or use a different model.');
      process.exit(1);
      return; // Explicit return for testing environments where process.exit is mocked
    }

    if (print) {
      process.stdout.write(`${aiMessage}\n`);
      return;
    }

    if (yes) {
      console.log(`🤖 Committing with message: "${aiMessage.split('\n')[0]}"`);
      commitChanges(aiMessage);
      return;
    }

    if (edit) {
      commitChanges(aiMessage, { edit: true });
      return;
    }

    const finalMessage = await confirmCommitMessage(aiMessage, {
      regenerate: () => generateCommitMessage(diff),
      edit: (message) => commitChanges(message, { edit: true }),
    });

    if (finalMessage === null) {
      return; // User declined, or the editor took over the commit.
    }

    commitChanges(finalMessage);
  } catch (error) {
    fail(error);
  }
};

// help, config and --version are the only things that work outside a repository.
const REQUIRES_REPOSITORY: Command[] = ['commit', 'pr', 'review', 'branch', 'changelog', 'hook'];

export const run = async (command: Command, options: RunOptions = {}): Promise<void> => {
  if (REQUIRES_REPOSITORY.includes(command) && !isGitRepository()) {
    console.error('❌ Not in a git repository');
    process.exit(1);
    return; // Explicit return for testing environments where process.exit is mocked
  }

  switch (command) {
    case 'commit':
      return runCommit(options);
    case 'pr':
      return generatePRDescription({ print: options.print });
    case 'review':
      return performCodeReview({ print: options.print });
    case 'branch':
      return suggestBranchName({ print: options.print });
    case 'changelog':
      return generateChangelog({ print: options.print, from: options.from, to: options.to });
    case 'hook':
      // parseArgs guarantees an action; the fallback only keeps the type checker honest.
      return runHookCommand(options.hookAction ?? 'show');
    case 'config':
      return console.log(describeConfig());
    case 'help':
      return showHelp();
  }
};

const main = async () => {
  const parsed = parseArgs(process.argv.slice(2));
  const { command, model, print, yes, all, edit, body, from, to, hookAction, showVersion, error } = parsed;

  if (error) {
    console.error(`❌ ${error}\n`);
    showHelp();
    process.exit(1);
  }

  if (showVersion) {
    console.log(getVersion());
    return;
  }

  // Command-line flags beat every config file and environment variable.
  setOverrides({
    ...(model !== undefined ? { model } : {}),
    ...(body !== undefined ? { body } : {}),
  });

  try {
    await run(command, { print, yes, all, edit, from, to, hookAction });
  } catch (err) {
    fail(err);
  }
};

// Skip execution when imported by tests.
if (require.main === module) {
  main();
}
