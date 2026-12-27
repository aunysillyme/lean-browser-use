# Measure browser context

Run the meter on your own Claude Code transcripts:

```sh
npx lean-browser-use measure
npx lean-browser-use measure --dir ./transcripts --since 2026-10-25 --json
```

The default directory is the selected Claude config directory's `projects` folder. The meter walks JSONL files recursively, including subagent transcripts. `--dir` selects another tree, `--since YYYY-MM-DD` filters line timestamps, and `--json` returns the same measurements in structured form.

## What counts

A browser step is a unique assistant `message.id` with a browser `tool_use` block. Recognized prefixes are `mcp__claude-in-chrome__`, `mcp__Claude_Browser__`, `mcp__Control_Chrome__`, `mcp__playwright__`, and `mcp__chrome-devtools__`. A batch counts once, even when it contains many browser actions.

For each step the meter adds `input_tokens`, `cache_creation_input_tokens`, and `cache_read_input_tokens`. An assistant message can appear on several transcript lines. The meter keeps the largest total for that id as final usage, preserving the browser-step classification across its lines.

A step belongs to the runner group when any of its lines has `isSidechain` set to true or the browser call appears only in files under `/subagents/`. If a main browser call is copied into a subagent transcript, it counts once in main unless an explicit sidechain marker identifies it as a runner step. Unreadable lines are skipped and counted in `skipped_lines`.

## Read the result

| Field | Meaning |
| --- | --- |
| Group | Main session or runner. |
| Steps | Distinct assistant messages using browser tools. |
| Median | Typical input-context tokens per step. |
| p90 | Input-context tokens near the upper end of the observed steps. |
| Total | Sum of input-context tokens across browser steps. |
| `reread_share` | Cache-read plus cache-creation tokens divided by total input-context tokens. |
| `ratio` | Main median divided by runner median, reported when each has at least 3 steps. |
| `skipped_lines` | Malformed transcript or helper log lines, plus unreadable files. |

`helper` totals calls, input tokens, output tokens and logged USD by model from `~/.cache/lean-browser-use/helper-usage.jsonl`. `LBU_CACHE_DIR` selects the log directory, and `--since` filters calls by their `at` timestamp.

`whole_run` counts every distinct assistant message, including work outside browser steps. It sums input, cache writes and cache reads as `context_total` and reports output separately, with a per-model breakdown in JSON.

The default output is a short table for main and runner, followed by summary information. With an empty transcript tree it prints `no browser steps found` and exits 0. Generate a real example from the synthetic fixtures with:

```sh
node bin/lean-browser-use.mjs measure --dir test/fixtures/transcripts
```

Output from the synthetic fixtures with an empty helper log:

```text
group   steps   median   p90   total   reread_share
main    3       400      600   1200    0.5000
runner  3       200      300   600     0.5000
ratio   2
skipped_lines   1
helper   calls=0   input=0   output=0   usd=0
whole_run   calls=7   context_total=2797   output=6993
```

The browser table compares context volume. Cached tokens can have different pricing. Different jobs, model behavior, and transcript coverage also affect the result. Compare similar work and keep the counts beside the ratio. The meter reads local usage records and omits message text and tool inputs.

## Package measurements

[proof/results.json](../proof/results.json) measures the package: tarball size, file count, dependencies, passing tests, guard timings, install time, and covered guard rules. Reproduce it with `npm run proof`. These generated rows give their command, measurement date, and expiry. An expired row warns during `npm run check`; expiry does not block checks or a release. The twenty paired benchmark rows are copied or derived from the saved run in [proof/benchmark.json](../proof/benchmark.json), carry no expiry, and are never re-measured by the proof script. Read [the benchmark](benchmark.md) for conditions, exact counts, and reproduction steps. They give a ballpark for that run; use the meter on your own transcripts to compare your work.
