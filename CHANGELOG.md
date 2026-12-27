# Changelog

All notable changes to this project are documented here, following [Keep a Changelog](https://keepachangelog.com).

## [Unreleased]

## [0.2.0] - 2026-12-26

### Added

- `ask` answers questions about public pages, with quotes checked against the page text.
- `click` does public page tasks in a separate empty browser and stops before it sends, buys, deletes or signs in.
- Both use your own OpenAI or Gemini key. With no key, the skill uses the runner agent as before.
- `measure` reports helper model cost and whole-run totals.
- On new public tasks, `ask` and `click` cost 49% less than a plain browser and used 64% fewer Claude tokens. Two other sets cost 24% and 39% less.
- `scripts/bench.mjs` compares the package with a plain browser on the same tasks.

### Changed

- Node 22 or newer is required.
- The headline is the measured 24% to 49% cost saving of `ask` and `click`. The runner agent keeps its earlier 3% and 25% figures.
- The README and site show the 0.2.0 benchmark recording in place of the earlier trailer.
- The skill is one short routing table.
- Test files are no longer in the npm download.
- This release includes everything listed under 0.1.5, which was not published to npm.

## [0.1.5] - 2026-11-29

### Fixed

- The runner agent no longer lists `shortcuts_list` and `shortcuts_execute`, which Claude Code 2.1.319 removed from Claude in Chrome.
- `uninstall` removes an empty package-created `settings.json` so a fresh install and uninstall leave no leftover config directory.
- Marked `0.1.4` verified in `website/release.json` and refreshed the saved landing mock, proof measurements, and canonical sibling set.
- Documented `--no-stop-gate`, `touch.sh`, `stop-gate.sh`, and companion host support in the installation and guard guides.

### Changed

- Parallelized `npm test`, cached unchanged source checks, deduplicated n-gram term hashes, hoisted hook regexes, and removed extra subshell spawns in hook shims.
- Scoped `scorecard.yml` workflow permissions to least privilege and updated `release-tooling` to `npm` `12.2.3`.
- Aligned `package.json` homepage, expanded npm discovery keywords, and updated the twenty selected GitHub topics in `REPO_SETTINGS.md`.

## [0.1.4] - 2026-11-10

### Changed

- Hardened workflow credentials and published the verified package artifact.
- Documented security response targets and current repository protections.
- Test jobs run on GitHub-hosted runners.

## [0.1.3] - 2026-10-31

### Fixed

- Docs, agent and skill text run the CLI as `npx lean-browser-use <verb>`, since `npx` installs nothing on PATH.
- Installed files no longer link to docs that are not installed.
- The privacy gate accepts Dependabot's sign-off trailer; every other email stays blocked.
- The privacy gate accepts the Hermes Agent co-author trailer.

### Changed

- Code scanning findings hardened and release tooling pinned; Dependabot keeps release tooling updated.
- The release workflow creates the GitHub release page.
- Test jobs run on instabox-medium runners.

## [0.1.2] - 2026-10-28

### Added

- PostToolUse touch hook records browser actions and successful closes per session and subagent.
- Stop and runner SubagentStop gate requests closure once per dirty stretch, with the exact close tool.
- `keep --reason` command holds browser surfaces for the user, including subagent surfaces.
- `doctor` open-surfaces check reports dirty browser surfaces older than ten minutes.
- `--no-stop-gate` install flag disables touch and stop-gate registration. The gate is on by default.

### Changed

- Cleanup guide and runner steps explain that closing the run's tabs ends browser control.

## [0.1.1] - 2026-10-27

### Added

- Full after-use cleanup steps for the runner and main session, including tabs, Browser panes, shell tasks, scratch files and verification.
- Cleanup guide on the website, with links from the README, runner agent, skill reference and `llms.txt`.
- `cleanup` command: dry run by default, `--apply` ends only leased automation processes, children first, with SIGTERM, a 3 second wait, then SIGKILL for the same process. It prints one summary line.
- `spawn` command: starts a process detached and records a lease (process id, start time, command line, session).
- Cleanup hooks for SubagentStop, Stop and SessionEnd, registered by the installer and removed by `uninstall`; each exits 0 on every path.
- `doctor` check that reports leftover leased processes and exits 1 when any exist.
- Runner agent and cleanup reference end with the exact cleanup command.

### Changed

- `uninstall` removes hook events it leaves empty instead of keeping empty lists.

## [0.1.0] - 2026-10-25

### Added

- Dollar cost rows and an about 25% cheaper headline, the best of two measured runs on one setup.

- Whole-run context totals of 2,657,290 plain and 2,846,792 runner, with the 15.54-step break-even flagged as an estimate.
- One paired browser-token benchmark with static proof, exact counts, and reproduction guidance.

- Browser method skill, focused references, and a fresh-context runner.
- Browser and cheap-helper packet templates with evidence and cleanup contracts.
- Pick and retry guards plus a batching nudge.
- Local installer, doctor, hash-aware uninstall, and transcript meter.
- Optional compile-once page reader and SearXNG companion.
- Offline checks, package measurements, provenance, and contribution guides.

[0.2.0]: https://github.com/aunysillyme/lean-browser-use/compare/v0.1.5...v0.2.0
[0.1.5]: https://github.com/aunysillyme/lean-browser-use/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/aunysillyme/lean-browser-use/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/aunysillyme/lean-browser-use/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/aunysillyme/lean-browser-use/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/aunysillyme/lean-browser-use/releases/tag/v0.1.1
[0.1.0]: https://github.com/aunysillyme/lean-browser-use/releases/tag/v0.1.0
