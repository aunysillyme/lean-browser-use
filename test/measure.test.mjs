import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { measureData, summarize } from '../src/measure.mjs';
import { cli, root, temp } from './helpers.mjs';
const fixture = path.join(root, 'test/fixtures/transcripts');
test('measure deduplicates final usage, counts batches once and splits sidechains', () => {
  const { main, runner, ratio, skipped_lines } = measureData(fixture, undefined, { helperFile: path.join(fixture, 'missing') });
  assert.deepEqual({ main, runner, ratio, skipped_lines }, { main: { steps: 3, median: 400, p90: 600, total: 1200, reread_share: 0.5 }, runner: { steps: 3, median: 200, p90: 300, total: 600, reread_share: 0.5 }, ratio: 2, skipped_lines: 1 });
});
test('JSON and table contain only metrics; since filters and invalid dates exit 2', t => {
  const cache = temp(t);
  const env = { LBU_CACHE_DIR: cache };
  const r = cli(['measure', '--dir', fixture, '--json'], { env }); assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), measureData(fixture, undefined, { helperFile: path.join(cache, 'helper-usage.jsonl') }));
  assert.ok(!r.stdout.includes('PRIVATE_FIXTURE_CONTENT')); assert.equal(JSON.parse(r.stdout).whole_run.models.synthetic.calls, 7);
  const table = cli(['measure', '--dir', fixture], { env }); assert.match(table.stdout, /group\tsteps\tmedian\tp90\ttotal\treread_share/);
  assert.match(table.stdout, /^helper\tcalls=0\tinput=0\toutput=0\tusd=0$/m);
  assert.match(table.stdout, /^whole_run\tcalls=7\tcontext_total=2797\toutput=6993$/m);
  const filtered = measureData(fixture, '2026-10-26');
  assert.equal(filtered.main.steps, 0); assert.equal(filtered.whole_run.calls, 0);
  assert.equal(cli(['measure', '--dir', fixture, '--since', '2026-02-30']).status, 2);
});
test('missing folder and empty transcripts succeed without steps', t => {
  const dir = temp(t); const r = cli(['measure', '--dir', path.join(dir, 'missing')]);
  assert.equal(r.status, 0); assert.match(r.stdout, /no browser steps found/);
  assert.equal(measureData(dir).ratio, null);
});
test('largest usage line can omit tools, and malformed rows are counted', t => {
  const dir = temp(t);
  const row = { type: 'assistant', message: { id: 'a', content: [{ type: 'tool_use', name: 'mcp__playwright__read' }], usage: { input_tokens: 10 } } };
  const last = { ...row, message: { ...row.message, content: [], usage: { input_tokens: 90 } } };
  fs.writeFileSync(path.join(dir, 'a.jsonl'), [JSON.stringify(row), JSON.stringify(last), 'null', '{bad', JSON.stringify({ type: 'assistant' })].join('\n'));
  assert.equal(measureData(dir).main.total, 90); assert.equal(measureData(dir, undefined, { helperFile: path.join(dir, 'missing') }).skipped_lines, 3);
  assert.equal(measureData(dir).ratio, null);
});
test('median uses middle pair, p90 uses nearest rank and zero share is defined', () => {
  assert.deepEqual(summarize([{ total: 10, cached: 2 }, { total: 20, cached: 4 }]), { steps: 2, median: 15, p90: 20, total: 30, reread_share: 0.2 });
  assert.equal(summarize([{ total: 0, cached: 0 }]).reread_share, 0);
});

test('split messages keep runner attribution regardless of usage or line order', t => {
  const dir = temp(t);
  const tool = { type: 'assistant', isSidechain: true, message: { id: 'split',
    content: [{ type: 'tool_use', name: 'mcp__playwright__read' }], usage: { input_tokens: 10 } } };
  for (const input_tokens of [10, 90]) {
    const usage = { type: 'assistant', message: { id: 'split', content: [], usage: { input_tokens } } };
    for (const rows of [[tool, usage], [usage, tool]]) {
      fs.writeFileSync(path.join(dir, 'split.jsonl'), rows.map(row => JSON.stringify(row)).join('\n'));
      const result = measureData(dir);
      assert.equal(result.main.steps, 0);
      assert.equal(result.runner.steps, 1);
      assert.equal(result.runner.total, input_tokens);
    }
  }
});

test('a copied parent call stays in main while runner-only calls use the folder hint', t => {
  const dir = temp(t);
  const nested = path.join(dir, 'subagents');
  fs.mkdirSync(nested);
  const call = id => JSON.stringify({ type: 'assistant', isSidechain: false, message: { id,
    content: [{ type: 'tool_use', name: 'mcp__playwright__read' }], usage: { input_tokens: 90 } } });
  fs.writeFileSync(path.join(nested, 'runner.jsonl'), [call('parent'), call('runner')].join('\n'));
  for (const name of ['a.jsonl', 'z.jsonl']) {
    const mainFile = path.join(dir, name);
    fs.writeFileSync(mainFile, call('parent'));
    const result = measureData(dir);
    assert.equal(result.main.steps, 1);
    assert.equal(result.runner.steps, 1);
    assert.equal(result.main.total, 90);
    assert.equal(result.runner.total, 90);
    fs.unlinkSync(mainFile);
  }
});

test('helper calls use the selected log, split by model and respect the UTC cutoff', t => {
  const home = temp(t), dir = temp(t);
  const cache = path.join(home, '.cache/lean-browser-use');
  fs.mkdirSync(cache, { recursive: true });
  const helperFile = path.join(cache, 'helper-usage.jsonl');
  const row = { at: '2026-10-25T00:00:00Z', command: 'example', seconds: 1, model: 'first', input: 8, output: 3, usd: 0.125 };
  const rows = [{ ...row, at: '2026-10-24T23:59:59Z' }, row, row, { ...row, model: '__proto__' }];
  const invalid = [{ ...row, input: -1 }, { ...row, output: '3' }, { ...row, at: '2026-02-30T00:00:00Z' }, { ...row, at: 'bad' }, { ...row, model: '' }, { ...row, usd: null }];
  fs.writeFileSync(helperFile, [...rows, ...invalid].map(r => JSON.stringify(r)).concat('{broken').join('\n'));
  const result = measureData(dir, undefined, { helperFile });
  assert.equal(result.skipped_lines, invalid.length + 1);
  assert.equal(result.helper.calls, 4);
  const defaultLog = cli(['measure', '--dir', dir, '--json'], { env: { HOME: home, LBU_CACHE_DIR: '' } });
  assert.equal(defaultLog.status, 0, defaultLog.stderr);
  assert.deepEqual(JSON.parse(defaultLog.stdout), result);
  const filtered = cli(['measure', '--dir', cache, '--since', '2026-10-25', '--json'], { env: { LBU_CACHE_DIR: cache } });
  assert.equal(filtered.status, 0, filtered.stderr);
  assert.equal(JSON.parse(filtered.stdout).skipped_lines, invalid.length + 1);
  assert.deepEqual(JSON.parse(filtered.stdout).helper, { calls: 3, input: 24, output: 9, usd: 0.375, models: {
    first: { calls: 2, input: 16, output: 6, usd: 0.25 }, ['__proto__']: { calls: 1, input: 8, output: 3, usd: 0.125 }
  } });
  const missing = measureData(dir, undefined, { helperFile: path.join(cache, 'missing') });
  assert.deepEqual(missing.helper, { calls: 0, input: 0, output: 0, usd: 0, models: {} });
  assert.equal(missing.skipped_lines, 0);
});

test('whole_run counts split non-browser messages once with their final usage', t => {
  const dir = temp(t);
  const row = (id, model, input, output, content = []) => ({ type: 'assistant', message: { id, model, content,
    usage: { input_tokens: input, cache_creation_input_tokens: 3, cache_read_input_tokens: 5, output_tokens: output } } });
  const rows = [row('text', 'first', 20, 8), row('text', 'first', 9, 2),
    row('tool', 'second', 7, 4, [{ type: 'tool_use', name: 'mcp__playwright__read' }])];
  fs.writeFileSync(path.join(dir, 'session.jsonl'), rows.map(r => JSON.stringify(r)).join('\n'));
  const result = measureData(dir);
  assert.equal(result.main.steps, 1);
  assert.deepEqual(result.whole_run, { calls: 2, context_total: 43, output: 12, models: {
    first: { calls: 1, input: 20, cache_write: 3, cache_read: 5, output: 8 },
    second: { calls: 1, input: 7, cache_write: 3, cache_read: 5, output: 4 }
  } });
});
