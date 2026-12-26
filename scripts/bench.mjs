// Paired benchmark on a clean machine: Claude Code driving a browser itself, against the same prompt with lean-browser-use.
// node scripts/bench.mjs --set unseen --runs 3 --model claude-sonnet-5-6 --out bench.json
// Needs: claude (signed in by environment), Chromium, OPENAI_API_KEY and optionally GEMINI_API_KEY and TYPESAFE_API_KEY.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const flag = (name, fallback) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1]; };
const runs = Number(flag('--runs', 3)), model = flag('--model', 'claude-sonnet-5-6'), out = path.resolve(flag('--out', 'bench.json'));
const only = flag('--arms', 'browser,lean').split(',');
const spec = JSON.parse(fs.readFileSync(path.join(root, 'scripts/bench-tasks.json'), 'utf8'));
const chrome = process.env.LBU_CHROME || ['chromium', 'google-chrome', 'chromium-browser'].map(name => { try { return execFileSync('which', [name], { encoding: 'utf8' }).trim(); } catch { return ''; } }).find(Boolean);
if (!chrome) throw new Error('No Chromium found; set LBU_CHROME.');
// tuned: used while building the commands. unseen: written afterwards, first run for the published numbers.
const set = flag('--set', 'unseen'), chosen = spec.sets[set];
if (!chosen) throw new Error('Use --set tuned or --set unseen.');
const work = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lbu-bench-'));
const tarball = path.join(work, execFileSync('npm', ['pack', '--silent', '--pack-destination', work], { cwd: root, encoding: 'utf8' }).trim().split('\n').at(-1));
const tasks = chosen.map((t, i) => `${i + 1}. ${t.ask}`).join('\n');
const ending = 'Do every task on the live pages, never from memory. Reply with only the numbered answers.';

function prepare(arm, run) {
  const dir = path.join(work, `${arm}-${run}`), config = path.join(dir, 'config'), project = path.join(dir, 'project'), cache = path.join(dir, 'cache');
  for (const d of [config, project, cache]) fs.mkdirSync(d, { recursive: true });
  const args = ['-p', '--model', model, '--output-format', 'json', '--strict-mcp-config'];
  if (arm === 'browser') {
    const mcp = path.join(dir, 'mcp.json');
    fs.writeFileSync(mcp, JSON.stringify({ mcpServers: { playwright: { command: 'npx', args: ['-y', `@playwright/mcp@${spec.playwright_mcp}`, '--headless', '--isolated', '--no-sandbox', '--executable-path', chrome] } } }));
    args.push('--mcp-config', mcp, '--allowedTools', 'mcp__playwright', '--disallowedTools', 'Bash,WebFetch,WebSearch,Agent,Task');
    return { dir, config, project, cache, args, prompt: `Use the browser tools for these tasks.\n${tasks}\n${ending}` };
  }
  execFileSync('npm', ['init', '-y'], { cwd: project, stdio: 'ignore' });
  execFileSync('npm', ['install', '--no-audit', '--no-fund', tarball], { cwd: project, stdio: 'ignore' });
  execFileSync(path.join(project, 'node_modules/.bin/lean-browser-use'), ['install', '--claude-dir', config, '--yes'], { stdio: 'ignore' });
  args.push('--allowedTools', 'Skill,Read,Bash(npx lean-browser-use:*)', '--disallowedTools', 'WebFetch,WebSearch');
  return { dir, config, project, cache, args, prompt: `Use the lean-browser-use skill for these tasks.\n${tasks}\n${ending}` };
}
const claude = ({ config, project, cache, args, prompt }) => new Promise(resolve => {
  const started = Date.now();
  const child = spawn('claude', args, { cwd: project, env: { ...process.env, CLAUDE_CONFIG_DIR: config, LBU_CACHE_DIR: cache, LBU_CHROME: chrome } });
  let stdout = '', stderr = '';
  child.stdout.on('data', d => stdout += d); child.stderr.on('data', d => stderr += d);
  const timer = setTimeout(() => child.kill('SIGKILL'), 420000);
  child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr, seconds: (Date.now() - started) / 1000 }); });
  child.stdin.end(prompt);
});
const squash = s => String(s).toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}.]+/gu, ' ').trim();
async function one(arm, run) {
  const place = prepare(arm, run), got = await claude(place);
  let reply = {}; try { reply = JSON.parse(got.stdout); } catch { reply = { result: '', error: (got.stderr || got.stdout).slice(-400) }; }
  const text = squash(reply.result || '');
  const right = chosen.map(t => t.expect.every(e => text.includes(squash(e))));
  const usage = Object.values(reply.modelUsage || {});
  const sum = key => usage.reduce((n, u) => n + (u[key] || 0), 0);
  const ledger = path.join(place.cache, 'helper-usage.jsonl');
  const helper = fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  const helperUsd = helper.reduce((n, h) => n + h.usd, 0);
  const row = { arm, run, right: right.filter(Boolean).length, of: right.length, each: right, seconds: Number(got.seconds.toFixed(1)), turns: reply.num_turns ?? null,
    claude_tokens: sum('inputTokens') + sum('cacheReadInputTokens') + sum('cacheCreationInputTokens'), claude_output: sum('outputTokens'), claude_usd: Number((reply.total_cost_usd || 0).toFixed(5)),
    helper_calls: helper.length, helper_tokens: helper.reduce((n, h) => n + h.input + h.output, 0), helper_usd: Number(helperUsd.toFixed(5)), total_usd: Number(((reply.total_cost_usd || 0) + helperUsd).toFixed(5)), reply: reply.result || reply.error };
  console.error(JSON.stringify({ ...row, reply: String(row.reply).slice(0, 300) }));
  return row;
}
const rows = [];
try {
  // One session at a time, arms alternating, so neither side gets a quieter machine.
  for (let run = 1; run <= runs; run++) for (const arm of run % 2 ? only : [...only].reverse()) rows.push(await one(arm, run));
  const median = list => { const s = [...list].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
  const summary = Object.fromEntries(only.map(arm => { const mine = rows.filter(r => r.arm === arm); return [arm, Object.fromEntries(['right', 'seconds', 'claude_tokens', 'total_usd'].map(k => [k, median(mine.map(r => r[k]))]))]; }));
  fs.writeFileSync(out, `${JSON.stringify({ measured: new Date().toISOString().slice(0, 10), model, set, claude_code: execFileSync('claude', ['--version'], { encoding: 'utf8' }).trim(), node: process.version, tasks: chosen.map(t => t.ask), summary, rows }, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
} finally { if (process.argv.includes('--keep')) console.error(`kept ${work}`); else fs.rmSync(work, { recursive: true, force: true }); }
