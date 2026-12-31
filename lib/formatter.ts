/**
 * AI Commit Tool - Message Formatting & User Interaction
 *
 * @author Edwin Menjivar
 * @copyright © 2024 Edwin Menjivar
 * @description Handles user confirmation and editing of generated commit messages
 */

import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { getGitDir, getEditor } from './git';
import { ask } from './prompt';

// Guards against an unrecognised answer looping forever on a non-interactive stdin.
const MAX_PROMPT_ATTEMPTS = 3;

export interface ConfirmOptions {
  /** Ask the model for another message. Enables the [r]egenerate choice. */
  regenerate?: () => Promise<string>;
  /** Hand the message to the editor (git commit --edit). Enables the [e]dit choice. */
  edit?: (message: string) => void;
}

/** Print a commit message with the subject on one line and any body indented below it. */
const showCommitMessage = (message: string): void => {
  const [subject, ...rest] = message.split('\n');
  console.log(`\n🤖 Generated commit message:`);
  console.log(`   "${subject}"`);

  const body = rest.join('\n').trim();
  if (body) {
    console.log('');
    for (const line of body.split('\n')) console.log(`   ${line}`);
  }
  console.log('');
};

/**
 * Confirm, replace, regenerate, edit or abandon the generated message.
 *
 * Returns the message to commit, or null when nothing more should be
 * committed: either the user declined, or they chose to edit and the `edit`
 * callback has taken over the commit. The prompt used to treat any
 * unrecognised answer as the commit message itself, so replying "no thanks"
 * committed a message reading "no thanks"; the choices are now explicit.
 */
export const confirmCommitMessage = async (
  initialMessage: string,
  { regenerate, edit }: ConfirmOptions = {}
): Promise<string | null> => {
  let message = initialMessage;
  showCommitMessage(message);

  const choices = [
    '[Y]es',
    '[n]o, write my own',
    ...(regenerate ? ['[r]egenerate'] : []),
    ...(edit ? ['[e]dit'] : []),
    '[q]uit',
  ].join(' / ');
  const letters = ['y', 'n', ...(regenerate ? ['r'] : []), ...(edit ? ['e'] : [])];

  // Only unrecognised answers count towards the limit; regenerating is a deliberate choice.
  let invalidAnswers = 0;

  while (invalidAnswers < MAX_PROMPT_ATTEMPTS) {
    const response = await ask(`Accept this message? ${choices}: `);

    if (response === null) {
      console.log('No input available. Commit cancelled.');
      return null;
    }

    const answer = response.trim().toLowerCase();

    if (answer === '' || answer === 'y' || answer === 'yes') {
      return message;
    }

    if ((answer === 'r' || answer === 'regenerate') && regenerate) {
      console.log('🤖 Generating another message...');
      const next = await regenerate();

      if (next) {
        message = next;
      } else {
        console.log('The model returned an empty message; keeping the previous one.');
      }

      showCommitMessage(message);
      continue;
    }

    if ((answer === 'e' || answer === 'edit') && edit) {
      edit(message);
      return null;
    }

    if (answer === 'q' || answer === 'quit') {
      console.log('Commit cancelled.');
      return null;
    }

    if (answer === 'n' || answer === 'no') {
      console.log('Please provide your commit message:');
      const replacement = (await ask('> '))?.trim();

      if (!replacement) {
        // Falling back to the message they just rejected would be the wrong default.
        console.log('No message provided. Commit cancelled.');
        return null;
      }

      return replacement;
    }

    console.log(`Please answer ${letters.join(', ')} or q.`);
    invalidAnswers++;
  }

  console.log('No valid response. Commit cancelled.');
  return null;
};

const showBlock = (title: string, text: string): void => {
  console.log(`\n${title}`);
  console.log('='.repeat(60));
  console.log(text);
  console.log('='.repeat(60));
};

export const confirmPRDescription = async (description: string, branchName: string): Promise<void> => {
  showBlock(`🤖 Generated PR description for branch: ${branchName}`, description);

  const answer = (await ask(`\nSave to file? [Y]es / [n]o / [e]dit in your editor: `))?.trim().toLowerCase();

  if (answer === undefined) {
    console.log('No input available. PR description not saved.');
    return;
  }

  if (answer === 'y' || answer === 'yes' || answer === '') {
    savePRDescription(description, branchName);
  } else if (answer === 'edit' || answer === 'e') {
    const filepath = savePRDescription(description, branchName);
    if (filepath) openInEditor(filepath);
  } else {
    console.log('PR description not saved.');
  }
};

export const displayCodeReview = async (review: string): Promise<void> => {
  showBlock('🔍 AI Code Review Results:', review);

  const answer = (await ask(`\nSave review to file? (y/n): `))?.trim().toLowerCase();

  if (answer === 'y' || answer === 'yes') {
    saveCodeReview(review);
  } else {
    console.log('Review not saved.');
  }
};

export const confirmChangelog = async (changelog: string, range: string): Promise<void> => {
  showBlock(`📋 Generated changelog for ${range}:`, changelog);

  const answer = (await ask(`\nSave to file? [Y]es / [n]o: `))?.trim().toLowerCase();

  if (answer === 'y' || answer === 'yes' || answer === '') {
    saveChangelog(changelog, range);
  } else {
    console.log('Changelog not saved.');
  }
};

/**
 * Resolve an output path inside .git/ai-commit, creating the directory.
 *
 * Falls back to the working directory only if the .git directory cannot be
 * located, so the output is never simply lost.
 */
const resolveOutputPath = (filename: string): string => {
  try {
    const outputDir = path.join(getGitDir(), 'ai-commit');
    fs.mkdirSync(outputDir, { recursive: true });
    return path.join(outputDir, filename);
  } catch {
    return path.join(process.cwd(), filename);
  }
};

/** Write a generated file and report where it went. Returns the path, or null when writing failed. */
const writeOutput = (filename: string, contents: string, label: string): string | null => {
  const filepath = resolveOutputPath(filename);

  try {
    fs.writeFileSync(filepath, contents);
    console.log(`✅ ${label} saved to: ${filepath}`);
    return filepath;
  } catch (error) {
    console.error(`❌ Failed to save ${label}: ${error instanceof Error ? error.message : error}`);
    return null;
  }
};

/** Make a ref or branch name safe to use inside a filename. */
const safeName = (name: string): string => name.replace(/[^a-zA-Z0-9]/g, '-');

const savePRDescription = (description: string, branchName: string): string | null =>
  writeOutput(`pr-description-${safeName(branchName)}.md`, description, 'PR description');

const saveCodeReview = (review: string): string | null => {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  return writeOutput(`code-review-${timestamp}.md`, review, 'Code review');
};

const saveChangelog = (changelog: string, range: string): string | null =>
  writeOutput(`changelog-${safeName(range)}.md`, `${changelog}\n`, 'Changelog');

/**
 * Open a file in the user's editor and wait for it to close.
 *
 * The editor comes from git (core.editor, then GIT_EDITOR, VISUAL, EDITOR),
 * which may include arguments such as `code --wait`, so it runs through the
 * shell with the path quoted.
 */
export const openInEditor = (filepath: string): void => {
  const editor = getEditor();
  if (!editor) {
    console.log('No editor configured. Set EDITOR or git config core.editor, then open the file above.');
    return;
  }

  const quoted = process.platform === 'win32' ? `"${filepath}"` : `'${filepath.replace(/'/g, `'\\''`)}'`;
  const result = spawnSync(`${editor} ${quoted}`, { stdio: 'inherit', shell: true });

  if (result.error || result.status !== 0) {
    console.error(`❌ Could not open ${editor}: ${result.error?.message ?? `exit code ${result.status}`}`);
  }
};

export const selectBranchName = async (suggestions: string[]): Promise<string | null> => {
  console.log(`\n🤖 Suggested branch names based on your changes:\n`);

  suggestions.forEach((suggestion, index) => {
    console.log(`   ${index + 1}. ${suggestion}`);
  });

  const answer = await ask(
    `\nSelect a branch name (1-${suggestions.length}) or type your own (or 'q' to quit): `
  );

  if (answer === null) {
    console.log('No input available. Branch creation cancelled.');
    return null;
  }

  const trimmedAnswer = answer.trim();

  if (trimmedAnswer.toLowerCase() === 'q' || trimmedAnswer.toLowerCase() === 'quit') {
    console.log('Branch creation cancelled.');
    return null;
  }

  const selection = parseInt(trimmedAnswer, 10);
  if (!isNaN(selection) && selection >= 1 && selection <= suggestions.length) {
    return suggestions[selection - 1];
  }

  if (trimmedAnswer.length > 0) {
    return trimmedAnswer;
  }

  console.log('Branch creation cancelled.');
  return null;
};
