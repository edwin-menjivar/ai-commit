# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] - 2026-12-31

First published release.

### Added

- `commit` generates a conventional commit message for the staged diff and lets you accept, rewrite, regenerate, open in your editor or abandon it.
- `--body` (or `AI_COMMIT_BODY=1`) asks for a short body under the subject for non-trivial changes; `--no-body` turns it off for one run.
- `--all` stages every change to tracked files before generating, like `git commit -a`; `--edit` opens the editor with the suggestion in place instead of asking.
- `changelog` summarises the commits since the latest tag (or any `--from`/`--to` range) as a Keep a Changelog section, sending only commit subjects and bodies.
- `config` prints every setting, its value and where it came from, with the API key masked.
- Settings can live in `.ai-commit.json` at the repository root (shared with the team) or `~/.config/ai-commit/config.json`: model, language, preferred scopes, extra instructions, commit bodies, excluded files and more. A file that holds an API key is refused.
- `AI_COMMIT_LANGUAGE` writes commit messages, PR descriptions, reviews and changelogs in another language while keeping types, scopes and identifiers as they are. `AI_COMMIT_SCOPES` and `AI_COMMIT_INSTRUCTIONS` steer the commit message prompt. `AI_COMMIT_MAX_DIFF_CHARS` adjusts the truncation limit.
- Model output is cleaned before use: code fences, wrapping quotes and labels such as "Commit message:" are stripped, and branch suggestions tolerate numbering and bullets.
- Prompts to save a PR description, review or changelog, and the branch picker, now end cleanly when stdin is not a terminal instead of hanging. The PR prompt's "edit" choice opens the saved file in your git editor.
- `pr` writes a pull request description from the branch's commits and diff.
- `review` performs a code review of the staged changes.
- `branch` suggests conventional branch names from the working changes and creates the chosen one.
- `hook install` sets up a `prepare-commit-msg` hook that pre-fills `git commit` with a suggested message; `hook uninstall` removes it and `hook show` prints the script. The hook never touches a hook it did not write, and `AI_COMMIT_SKIP=1` bypasses it for one commit.
- `--print` writes the generated text to stdout for any command, with progress on stderr and a non-zero exit when there is nothing to produce, so the tool works in git hooks, editors, scripts and CI.
- `--yes` commits the generated message without the prompt.
- `--model` overrides the model for one run; `--version` prints the installed version.
- Secrets are redacted from diffs before they are sent to a model, and the tool warns when the diff touches credential files.
- Lockfiles, minified bundles and source maps are left out of the diff sent to the model, with a stub so the model still knows they changed. `AI_COMMIT_EXCLUDE` adds patterns and `AI_COMMIT_DISABLE_EXCLUDES=1` turns the filter off.
- Credentials can live in a per-user config file at `~/.config/ai-commit/.env` (respects `XDG_CONFIG_HOME`), so a globally installed CLI does not need a `.env` in every repository.
- Works with any OpenAI-compatible server via `OPENAI_API_BASE`, including Ollama and LM Studio. `AI_COMMIT_TIMEOUT_MS` adjusts the request timeout for slow local models.
- API failures are reported as plain explanations of what to fix (wrong key, unknown model, rate limit, unreachable server, timeout) instead of raw SDK errors.
- Generated PR descriptions and reviews are saved under `.git/ai-commit/`, never in the working tree.
- Git is always invoked with an argument array, so commit messages and branch names containing shell metacharacters are safe.

[Unreleased]: https://github.com/edwin-menjivar/ai-commit/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/edwin-menjivar/ai-commit/releases/tag/v1.0.0
