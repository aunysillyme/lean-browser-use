# lean-browser-use

[![npm version](https://img.shields.io/npm/v/lean-browser-use)](https://www.npmjs.com/package/lean-browser-use) [![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/aunysillyme/lean-browser-use/badge)](https://scorecard.dev/viewer/?uri=github.com/aunysillyme/lean-browser-use)
[![CI](https://github.com/aunysillyme/lean-browser-use/actions/workflows/check.yml/badge.svg)](https://github.com/aunysillyme/lean-browser-use/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Node](https://img.shields.io/badge/Node-supported-green)](package.json)

**Cut browser use cost 3% to 25% (about 14% across two runs) in Claude Code: run page work in a fresh runner, send it in bulk, and see your own saving.**

| New public web tasks | Plain browser | 0.2.0 | Change |
| --- | --- | --- | --- |
| Cost, helper included | $0.107 | $0.055 | 49% less |
| Claude tokens | 163K | 59K | 64% less |
| Time | 28.7 s | 20.0 s | 30% less |
| Right answers | 24/24 | 24/24 | Same |

![Terminal recording: the saved benchmark prints six runs a side, then medians of $0.107 against $0.055, 163K against 59K Claude tokens and 28.7 against 20.0 seconds](docs/proof.gif)

Medians of six runs a side on four tasks, using `ask` and `click` with an OpenAI and a Gemini key.
Two other task sets cost 24% and 39% less, and 0.2.0 was cheaper in 11 of 12 paired runs: [how it was measured](docs/benchmark.md#ask-and-click-against-a-plain-browser).

For Claude Code users who run browser work in their sessions.
You get a skill, a runner agent (a fresh subagent that does the browser work), three hooks and a token meter (the `measure` command that counts tokens per step).
Next: start a fresh Claude Code session and ask it to use the `lean-browser-use` skill.

Bulk means many steps and reads sent in one call; a packet is the brief that carries those steps.
A guard is a small hook that blocks a wasteful or unsafe step.

With no key, the skill uses the runner agent. In two measured runs the same browser task cost 3% and 25% less than in a plain session, about 14% less together (list API prices).
A browser step re-reads about 3x fewer tokens in the runner; the whole run reads a few percent more tokens, but the runner uses a cheaper model, so the bill falls: [see the benchmark](docs/benchmark.md).

```sh
npx lean-browser-use
```

`npx` runs the package without a permanent install.

![lean-browser-use: about 25 percent cheaper browser use, two measured runs, why the bill falls and the measure command](docs/trailer.gif)

Undo it with `npx lean-browser-use --uninstall`. Preview the install with `npx lean-browser-use --dry`.

## What it does

| Part | What you get |
| --- | --- |
| Ask | Answers from public pages, with quotes checked against the page text. |
| Click | Public page tasks in a separate empty browser that stops before it sends, buys or signs in. |
| Method skill | A route table for public pages, repeated reads, forms, and logged-in work. |
| Subagent runner | Browser execution in a fresh context, with named fields and an evidence handoff. |
| Packet briefs | Paste-ready scope, code, permissions, stop conditions, and cleanup checks. |
| Pick guard | A session-bound browser choice before page actions. |
| Retry guard | A stop on repeated waits, reloads, and fruitless reads. |
| Batch nudge | A reminder to combine predictable actions. |
| Optional page reader | Compile extraction once, then run it as code. |
| Optional search companion | Find links through your SearXNG instance (a self-hosted search engine), then read selected pages. |
| Token meter | Compare main and runner browser context in your local transcripts. |
| Installer and doctor | Managed files, preserved settings, health checks, and hash-aware removal. |

The installer has 0 runtime dependencies. [Package measurements](proof/results.json) include the reproduction commands and measurement dates.
The installer manages the package files and hooks in your Claude config, works offline, and leaves optional tool installation to you.

## What it saves

The runner agent, measured on an earlier version:

| Measurement | Plain session | Skill and runner | Change / token ratio |
| --- | --- | --- | --- |
| Run 1 cost | $0.5975 | $0.5787 | -3.15% |
| Run 2 cost | $0.5779 | $0.4319 | -25.26% |
| Per browser step (median tokens) | 188,487 | 59,725 | 3.16 |
| All browser steps | 1,506,374 | 725,151 | 2.08 |
| Everything the run read | 2,657,290 | 2,846,792 | 0.93 |

Savings vary with model, task and session size; measure your own transcripts.
Read [the benchmark and how to reproduce it](docs/benchmark.md), then measure your own transcripts.

## Ask and click

```sh
npx lean-browser-use ask https://example.com -q "What is this domain for?"
npx lean-browser-use click "On https://books.toscrape.com give the price of the cheapest Travel book."
```

A small helper model does the page work and Claude gets a short, checked answer.
Set `OPENAI_API_KEY` or `GEMINI_API_KEY` first. That company receives the page text and bills you for the calls.
With no key, the skill uses the runner agent. Logged-in pages always do.
Read [ask and click](docs/ask-and-click.md) for approvals, privacy and saved files.

## After you install

1. Start a fresh Claude Code session and ask it to use the `lean-browser-use` skill.
2. Run `npx lean-browser-use doctor` to check files, hooks, and available companion tools.
3. Try: "Use lean-browser-use to read the title from https://example.com, save the evidence, verify it, and report cleanup."

For logged-in work, choose your Chrome profile by name when asked. The runner receives that browser's deviceId (the id Claude in Chrome gives each connected browser) and a named tab.
The subagent runner runs the same packets on its own; a cheap helper is another option.
See [installation and activation](docs/install.md) for target directories and optional companions.

## Cleanup: nothing keeps running

Follow the [cleanup steps](docs/cleanup.md#cleanup-steps): the runner saves evidence, closes run-owned tabs and panes, stops its shell tasks, removes scratch, checks what remains and runs leased-process cleanup. Main then closes its remaining job tabs, stops its background tasks and servers, runs `npx lean-browser-use doctor`, verifies the runner's evidence and removes the handoff scratch.

The stop gate blocks once to request closure of run-owned tabs; use `npx lean-browser-use keep --reason "<why>"` to hold a tab for the user and say what stays open and why.

Every process the runner starts goes through `npx lean-browser-use spawn`, which records a lease. The runner's last command is:

```sh
npx --yes lean-browser-use cleanup --apply
```

It ends only leased automation processes, children first, with SIGTERM and a 3 second wait before SIGKILL for the same process. Registered hooks repeat the cleanup when a runner stops, a turn ends or the session ends, and `doctor` reports any leftover.
Your normal Chrome windows, your profile and any process without a lease are never touched. Add `--apply` yourself only after the dry run lists what you expect. See [cleanup](docs/cleanup.md).

## Part of a set

| Package | What it gives |
| --- | --- |
| [agent-personalizer](https://github.com/aunysillyme/agent-personalizer) | AI custom instructions from approved entries: a profile and rules for Claude Code, Codex, Cursor, Gemini CLI and ChatGPT, kept in sync from one source. |
| [model-orchestrator](https://github.com/aunysillyme/model-orchestrator) | Model router for AI coding agents: routes routine work to cheaper models with routing rules, 8 subagents, hooks and a CLI runner |
| [repo-build-skill](https://github.com/aunysillyme/repo-build-skill) | Skill pack that teaches your AI to build, release and launch a GitHub repo: stack pick, README, AGENTS.md, llms.txt, repo SEO and AEO, trusted publishing. |
| [website-build-skill](https://github.com/aunysillyme/website-build-skill) | A skill pack that turns your AI into an expert website builder: current research, design, code, accessibility, speed, SEO and security, alone or as a team. |
| **lean-browser-use** | Cut Claude Code browser use cost 3% to 25% (about 14% in 2 runs): fresh runner subagent, bulk reads, 3 guards and a token meter. One npx command. |
| [lean-computer-use](https://github.com/aunysillyme/lean-computer-use) | Background Mac computer control for AI agents: desk tools, a fresh runner subagent, retry guards and a transcript token meter, installed with one command |
| [decompose](https://github.com/aunysillyme-dev/aunx-decompose) | Task planner and wave checker for AI coding agents: splits prompts into checkable units and parallel waves, rejecting cycles and overlapping writes |
| [aunx-skills](https://github.com/aunysillyme-dev/aunx-skills) | Ten standalone agent skills for Claude Code, Codex, Cursor and Gemini CLI: full output keeper, number guard, docs fetch ladder, rename sweep and more |
| [stack](https://github.com/aunysillyme-dev/stack) | AI tools list for everything you build with AI: curated stacks of tools, models and workflows as open JSON. Video and design live, more coming. |

## Measure your own saving

```sh
npx lean-browser-use measure
```

The table compares main and runner groups: steps, median, p90, total input-context tokens, and reread share.
The summary includes a main-to-runner median ratio when enough steps are present and a count of skipped lines.
It measures context volume and reports counts without exposing message text or tool inputs.
See [how the meter counts](docs/measure.md) to choose a transcript directory, filter dates, or request JSON.

## Common questions

### How do I install browser-use tools for Claude Code?

Run `npx lean-browser-use`, then start a fresh Claude Code session and invoke the skill.
The installer copies the method, runner, briefs, and guards into your selected Claude config directory.

### Can a subagent run browser work on its own?

Yes: the subagent runner handles the full browser route with the same packets.
Run `npx lean-browser-use doctor` to inspect the tools your machine provides, then follow the [route table](skills/lean-browser-use/references/route-by-job.md).

### How do I install into just this project?

Run `npx lean-browser-use --project` to target the current project's `.claude` directory.
Check it with `npx lean-browser-use doctor --claude-dir ./.claude`.

### How do I add the page reader and search?

Run `npx lean-browser-use --with-reader` to copy both companions.
The reader and search companions use tools you install separately; see their setup guides: [reader](docs/reader.md) and [search](docs/search.md).

### How do I check browser hooks after installing?

Run `npx lean-browser-use doctor`; hook behavior on your Claude Code version is confirmed there.
For payload examples and stop rules, read [the guards guide](docs/guards.md).

## Uninstall

```sh
npx lean-browser-use uninstall
```

Preview with `npx lean-browser-use uninstall --dry`.
Removal uses install-time hashes: edited files stay and are listed, while owned hook registrations are removed from settings.
Use `--claude-dir` to target the same directory as the install; follow printed manual steps for hooks pasted by hand.

## Read next

- [Install and manage](docs/install.md): every flag, target path, health check, and removal behavior.
- [Ask and click](docs/ask-and-click.md): keys, privacy, approvals and results.
- [How the method works](docs/how-it-works.md): prepare, route, batch, verify, and clean up.
- [Guards](docs/guards.md): selection, retry bounds, batching, and fail-open checks.
- [Cleanup](docs/cleanup.md): leases, the cleanup command, hooks, and what is never touched.
- [Page reader](docs/reader.md): compile a public extraction and reuse it as code.
- [Search](docs/search.md): find URLs with the optional SearXNG companion.
- [Benchmark](docs/benchmark.md): the paired run, exact counts, and how far to trust the ballpark.
- [Measure](docs/measure.md): count local browser context and read the comparison.
- [Provenance](docs/PROVENANCE.md): public names, upstream ideas, and evidence boundaries.

**For agents:** [llms.txt](llms.txt) maps the docs; [AGENTS.md](AGENTS.md) defines repository work. Use `npx lean-browser-use doctor` for a headless check.

## Contributing

Bring a reproducible browser failure, a tool-family fixture, a reader spec, or a docs fix.
[CONTRIBUTING.md](CONTRIBUTING.md) gives the checks and review expectations.

## Credits

- [trycua/cua](https://github.com/trycua/cua), MIT: the sibling's background native-app driver.
- [Jev research client / typesafe-sdk](https://pypi.org/project/typesafe-sdk/) and [its source](https://github.com/typesafe-ai/typesafe-sdk-python), MIT: index-choice and packet techniques.
- [browser-use/jev-ultrafast](https://github.com/browser-use/jev-ultrafast), MIT: packet ideas.
- [Crawl4AI](https://github.com/unclecode/crawl4ai), Apache-2.0: reader fetching and text extraction.
- [SearXNG](https://github.com/searxng/searxng), AGPL-3.0: the search container referenced by the companion.
- [rtk](https://github.com/rtk-ai/rtk), Apache-2.0: shell-output compression techniques.
- [fetchapi.co](https://fetchapi.co): the compile-once idea, reimplemented here from scratch; idea credit only.
- [Anthropic's Claude in Chrome](https://claude.com/chrome): the logged-in browser integration, under Anthropic's service terms.
- [Keep a Changelog](https://keepachangelog.com), MIT, and [Contributor Covenant](https://www.contributor-covenant.org), CC-BY-4.0: repository conventions.

Credits describe each upstream contribution; see [CREDITS.md](CREDITS.md).

## License

[MIT](LICENSE). Copyright Auny LLC and contributors.
