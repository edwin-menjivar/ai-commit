/**
 * AI Commit Tool - Changelog Generator
 *
 * @author Edwin Menjivar
 * @copyright © 2024 Edwin Menjivar
 * @description Summarises the commits since the last tag (or any range) as a Keep a Changelog section
 */

import { getCommitLog, getLatestTag, revisionExists } from './git';
import { generateChangelog as generateChangelogAI } from './ai';
import { confirmChangelog } from './formatter';
import { CommandOptions, makeStatus, nothingToPrint } from './output';

export interface ChangelogOptions extends CommandOptions {
  /** Start of the range (exclusive). Defaults to the most recent tag, or the first commit. */
  from?: string;
  /** End of the range (inclusive). Defaults to HEAD. */
  to?: string;
}

/**
 * Work out the `from..to` range to summarise. Without a tag the whole history
 * up to `to` is used, which is what a project wants for its first release.
 */
export const resolveRange = (from?: string, to = 'HEAD'): { range: string; label: string } => {
  const start = from ?? getLatestTag() ?? undefined;

  for (const ref of [start, to]) {
    if (ref && !revisionExists(ref)) {
      throw new Error(`Unknown revision: ${ref}`);
    }
  }

  if (!start) {
    return { range: to, label: `all commits up to ${to}` };
  }

  return { range: `${start}..${to}`, label: `${start}..${to}` };
};

export const generateChangelog = async ({
  print = false,
  from,
  to,
}: ChangelogOptions = {}): Promise<void> => {
  const status = makeStatus(print);

  try {
    const { range, label } = resolveRange(from, to);

    status(`\n🔍 Collecting commits for ${label}...`);

    const log = getCommitLog(range);

    if (!log.trim()) {
      status(`❌ No commits found in ${label}.`);
      if (!from) status('   Pass --from <ref> to summarise an older range.');
      return nothingToPrint(print);
    }

    const count = log.split('\n').filter((line) => /^[0-9a-f]{7,} /.test(line)).length;
    status(`📝 Found ${count} commit${count === 1 ? '' : 's'}`);
    status('🤖 Generating changelog...');

    const changelog = await generateChangelogAI(log, label);

    if (!changelog.trim()) {
      status('❌ The model returned an empty changelog. Try again or use a different model.');
      return nothingToPrint(print);
    }

    if (print) {
      process.stdout.write(`${changelog}\n`);
      return;
    }

    await confirmChangelog(changelog, label);
  } catch (error) {
    console.error(`❌ Failed to generate changelog: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
};
