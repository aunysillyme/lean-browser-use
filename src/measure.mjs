import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { configDir } from './paths.mjs';
import { refusal } from './util.mjs';
const browserTool = /^mcp__(claude-in-chrome|Claude_Browser|Control_Chrome|playwright|chrome-devtools)__/;
export function summarize(steps) {
  const values = steps.map(s => s.total).sort((a, b) => a - b), n = values.length;
  const total = values.reduce((a, b) => a + b, 0);
  return { steps: n, median: n ? (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2 : 0,
    p90: n ? values[Math.ceil(n * 0.9) - 1] : 0, total,
    reread_share: total ? steps.reduce((sum, step) => sum + step.cached, 0) / total : 0 };
}
const nonnegative = value => Number.isFinite(value) && value >= 0;
function validDay(day) {
  const time = Date.parse(day);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day;
}
function helperUsage(file, earliest) {
  const totals = { calls: 0, input: 0, output: 0, usd: 0 };
  const models = new Map();
  let text = '', skipped = 0;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { if (e.code !== 'ENOENT') skipped++; }
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const { at, command, model, input, output, usd, seconds } = JSON.parse(line);
      const time = Date.parse(at);
      if (typeof at !== 'string' || at[10] !== 'T' || !validDay(at.slice(0, 10)) || !Number.isFinite(time) ||
          typeof command !== 'string' || !command.trim() || typeof model !== 'string' || !model.trim() ||
          ![input, output, usd, seconds].every(nonnegative)) throw new Error();
      if (earliest !== null && time < earliest) continue;
      if (!models.has(model)) models.set(model, { calls: 0, input: 0, output: 0, usd: 0 });
      for (const counts of [totals, models.get(model)]) {
        counts.calls++; counts.input += input; counts.output += output; counts.usd += usd;
      }
    } catch { skipped++; }
  }
  return { helper: { ...totals, models: Object.fromEntries(models) }, skipped };
}
function wholeRun(messages) {
  const models = new Map();
  let context_total = 0, output = 0;
  for (const m of messages.values()) {
    const model = m.model ?? 'unknown';
    if (!models.has(model)) models.set(model, { calls: 0, input: 0, cache_write: 0, cache_read: 0, output: 0 });
    const counts = models.get(model);
    counts.calls++;
    for (const field of ['input', 'cache_write', 'cache_read', 'output']) counts[field] += m[field];
    context_total += m.total; output += m.output;
  }
  return { calls: messages.size, context_total, output, models: Object.fromEntries(models) };
}
export function measureData(dir, since, { helperFile } = {}) {
  if (since && !validDay(since)) throw refusal('--since needs a valid YYYY-MM-DD date.');
  const earliest = since ? Date.parse(since) : null;
  const cache = process.env.LBU_CACHE_DIR || path.join(os.homedir(), '.cache/lean-browser-use');
  const logPath = path.resolve(helperFile ?? path.join(cache, 'helper-usage.jsonl'));
  const messages = new Map(); let skipped_lines = 0;
  function visit(folder) {
    let entries;
    try { entries = fs.readdirSync(folder, { withFileTypes: true }); }
    catch (e) { if (e.code !== 'ENOENT') skipped_lines++; return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) { visit(file); continue; }
      if (!entry.isFile() || !file.endsWith('.jsonl') || file === logPath) continue;
      const inSubagents = file.split(path.sep).includes('subagents');
      let text; try { text = fs.readFileSync(file, 'utf8'); } catch { skipped_lines++; continue; }
      for (const line of text.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line);
          if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error();
          if (earliest !== null) {
            if (!Number.isFinite(Date.parse(row.timestamp))) { skipped_lines++; continue; }
            if (Date.parse(row.timestamp) < earliest) continue;
          }
          if (row.type !== 'assistant') continue;
          const m = row.message;
          if (!m || typeof m.id !== 'string' || !Array.isArray(m.content) || !m.usage) throw new Error();
          const counts = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].map(k => m.usage[k] ?? 0);
          if (!counts.every(nonnegative)) throw new Error();
          const browser = m.content.some(c => c.type === 'tool_use' && browserTool.test(c.name));
          const old = messages.get(m.id);
          const [input, cache_write, cache_read] = counts;
          const model = typeof m.model === 'string' && m.model ? m.model : undefined;
          const candidate = { model, input, cache_write, cache_read, total: input + cache_write + cache_read, cached: cache_write + cache_read,
            output: nonnegative(m.usage.output_tokens) ? m.usage.output_tokens : 0 };
          const usage = !old || candidate.total >= old.total ? candidate : old;
          const sidechain = row.isSidechain === true || !!old?.sidechain;
          const mainCall = (browser && !inSubagents) || !!old?.mainCall;
          messages.set(m.id, { ...usage, model: usage.model ?? model ?? old?.model, browser: browser || !!old?.browser, sidechain, mainCall });
        } catch { skipped_lines++; }
      }
    }
  }
  visit(path.resolve(dir));
  const steps = [...messages.values()].filter(m => m.browser);
  const main = summarize(steps.filter(s => s.mainCall && !s.sidechain));
  const runner = summarize(steps.filter(s => !s.mainCall || s.sidechain));
  const { helper, skipped } = helperUsage(logPath, earliest);
  return { main, runner, ratio: main.steps >= 3 && runner.steps >= 3 && runner.median > 0 ? main.median / runner.median : null, skipped_lines: skipped_lines + skipped,
    helper, whole_run: wholeRun(messages) };
}
export function measure(options = {}) {
  const result = measureData(options.dir || path.join(configDir(options), 'projects'), options.since, options);
  if (options.json) console.log(JSON.stringify(result, null, 2));
  else {
    if (!result.main.steps && !result.runner.steps) console.log('no browser steps found');
    console.log('group\tsteps\tmedian\tp90\ttotal\treread_share');
    for (const key of ['main', 'runner']) { const r = result[key]; console.log(`${key}\t${r.steps}\t${r.median}\t${r.p90}\t${r.total}\t${r.reread_share.toFixed(4)}`); }
    console.log(`ratio\t${result.ratio ?? 'needs at least 3 steps per group'}\nskipped_lines\t${result.skipped_lines}`);
    const { helper, whole_run } = result;
    console.log(`helper\tcalls=${helper.calls}\tinput=${helper.input}\toutput=${helper.output}\tusd=${helper.usd}`);
    console.log(`whole_run\tcalls=${whole_run.calls}\tcontext_total=${whole_run.context_total}\toutput=${whole_run.output}`);
  }
  return 0;
}
