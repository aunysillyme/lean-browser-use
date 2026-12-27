// Prints the saved ask-and-click benchmark: node scripts/show-bench.mjs [fresh|second|tuned]
import fs from 'node:fs';
const saved = JSON.parse(fs.readFileSync(new URL('../proof/web-benchmark.json', import.meta.url), 'utf8'));
const set = saved.sets[process.argv[2] || 'fresh'];
if (!set) throw new Error('Use fresh, second or tuned.');
const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, text) => color ? `\x1b[${code}m${text}\x1b[0m` : text;
const usd = n => `$${n.toFixed(3)}`, time = n => `${n.toFixed(1)} s`, tokens = n => `${Math.round(n / 1000)}K`;
const line = (label, plain, lean, change = '') => `${label.padEnd(24)}${plain.padEnd(18)}${paint(32, lean.padEnd(18))}${paint('1;32', change)}`;
const change = n => Math.round(n) === 0 ? 'Same' : `${Math.abs(Math.round(n))}% ${n > 0 ? 'less' : 'more'}`;
const { browser, lean } = set.median, less = set.percent_less;
const rows = arm => set.rows.filter(r => r.arm === arm), total = (arm, key) => rows(arm).reduce((n, r) => n + r[key], 0);
const each = r => `${usd(r.total_usd)}  ${time(r.seconds)}`;
const out = [
  paint(2, `${set.tasks.length} public web tasks, ${set.runs_per_side} runs a side, ${saved.model}`), '',
  paint(1, `${''.padEnd(24)}${'Plain browser'.padEnd(18)}${saved.version}`),
  ...rows('lean').map((r, i) => line(`run ${i + 1}`, each(rows('browser')[i]), each(r))), '',
  paint(1, `${'Median'.padEnd(24)}${'Plain browser'.padEnd(18)}${saved.version.padEnd(18)}Change`),
  line('Cost, helper included', usd(browser.total_usd), usd(lean.total_usd), change(less.total_usd)),
  line('Claude tokens', tokens(browser.claude_tokens), tokens(lean.claude_tokens), change(less.claude_tokens)),
  line('Time', time(browser.seconds), time(lean.seconds), change(less.seconds)),
  line('Right answers', `${total('browser', 'right')}/${total('browser', 'of')}`, `${total('lean', 'right')}/${total('lean', 'of')}`)
];
const pause = Number(process.env.BENCH_PAUSE || 0);
for (const text of out) { console.log(text); if (pause) await new Promise(done => setTimeout(done, pause)); }
