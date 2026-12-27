import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { temp, cli } from './helpers.mjs';
import { fetchPage, publicAddress, htmlText } from '../src/web/fetch.mjs';
import { ask, contains, normalize } from '../src/web/ask.mjs';

const address = parts => parts.join('.');
const publicIP = [93, 184, 216, 34].join('.');
function envFor(t) { return { OPENAI_API_KEY: 'reader-test', GEMINI_API_KEY: 'second-test', LBU_CACHE_DIR: path.join(temp(t), 'cache') }; }
function transport(handler) {
  return (url, options, callback) => {
    const req = new EventEmitter();
    req.destroy = error => { req.emit('error', error); req.emit('close'); };
    req.end = () => queueMicrotask(() => {
      const result = handler(url, options), res = new PassThrough();
      res.statusCode = result.status || 200; res.headers = result.headers || { 'content-type': 'text/html' };
      callback(res); res.end(result.body || ''); req.emit('close');
    });
    return req;
  };
}
const pageText = 'The launch date is Friday. ' + 'Ordinary page content. '.repeat(250);
const answer = (id, text = 'The launch date is Friday.') => ({ id, found: true, answer: 'Friday', quotes: [{ page: 0, text }] });
function optionsFor(t, extra = {}) {
  return { env: envFor(t), fetchPage: async url => ({ url, text: pageText, file: null, error: null, fast: true }), render: async () => { throw new Error('Rendering should be unnecessary.'); }, trap: async () => false, supported: async items => items.map(() => ({ score: 1, steers: false })), askJSON: async options => ({ value: { answers: JSON.parse(options.prompt).questions.map(q => answer(q.id)) }, input: 5, output: 2 }), ...extra };
}

test('private, loopback, link-local, CGNAT, multicast and metadata addresses are refused', async t => {
  for (const ip of [[0,1,2,3], [10,1,2,3], [127,0,0,1], [100,64,0,1], [100,127,255,255], [169,254,169,254], [172,16,0,1], [192,168,1,1], [224,0,0,1], [255,255,255,255], [168,63,129,16]].map(address).concat(['::1', '::', 'fc00::1', 'fe80::1', 'ff02::1', '::ffff:7f00:1', '2002:7f00:1::', '2001:db8::1'])) assert.equal(publicAddress(ip), false, ip);
  assert.equal(publicAddress(publicIP), true); assert.equal(publicAddress('2606:4700::1111'), true);
  let called = false;
  const result = await fetchPage('https://private.example/', { env: envFor(t), lookup: async () => [{ address: address([10,0,0,1]), family: 4 }], requestImpl: () => { called = true; } });
  assert.match(result.error, /Private/); assert.equal(called, false);
});
test('redirect to a private address is refused before connection and DNS is pinned', async t => {
  let calls = 0, lookups = 0;
  const result = await fetchPage('https://public.example/', { env: envFor(t), lookup: async host => { lookups++; return [{ address: host === 'public.example' ? publicIP : address([127,0,0,1]), family: 4 }]; }, requestImpl: transport((url, options) => {
    calls++; assert.equal(url.hostname, 'public.example');
    options.lookup('public.example', {}, (error, ip, family) => { assert.equal(error, null); assert.equal(ip, publicIP); assert.equal(family, 4); });
    return { status: 302, headers: { location: 'https://private.example/' } };
  }) });
  assert.match(result.error, /Private/); assert.equal(calls, 1); assert.equal(lookups, 2);
});
test('HTML conversion drops executable content, decodes entities and keeps optional addresses', () => {
  const html = '<style>bad</style><script>bad</script><noscript>bad</noscript><svg>bad</svg><template>bad</template><p>A &amp; B &#x1F600; &eacute;</p><div><a href="/help?a=1&amp;b=2">Help</a></div>';
  assert.equal(htmlText(html), 'A & B 😀 é\n\nHelp');
  assert.equal(htmlText(html, { links: true, url: 'https://example.com' }), 'A & B 😀 é\n\nHelp (https://example.com/help?a=1&b=2)');
});
test('public text and JSON pass through, cache permissions are private', async t => {
  const env = envFor(t);
  for (const type of ['text/plain', 'application/json']) {
    const result = await fetchPage('https://public.example/', { env, lookup: async () => [{ address: publicIP, family: 4 }], requestImpl: transport(() => ({ headers: { 'content-type': type }, body: '{"value":"&amp;"}' })) });
    assert.equal(result.error, null); assert.equal(result.text, '{"value":"&amp;"}'); assert.equal(fs.readFileSync(result.file, 'utf8'), result.text);
    if (process.platform !== 'win32') { assert.equal(fs.statSync(result.file).mode & 0o777, 0o600); assert.equal(fs.statSync(path.dirname(result.file)).mode & 0o777, 0o700); }
  }
});
test('oversized pages and redirect loops are bounded', async t => {
  const options = { env: envFor(t), lookup: async () => [{ address: publicIP, family: 4 }] };
  assert.match((await fetchPage('https://public.example/', { ...options, requestImpl: transport(() => ({ body: 'x'.repeat(5_000_001) })) })).error, /5 MB/);
  let calls = 0;
  assert.match((await fetchPage('https://public.example/', { ...options, requestImpl: transport(() => { calls++; return { status: 302, headers: { location: '/again' } }; }) })).error, /5 redirects/);
  assert.equal(calls, 6);
});
test('no-internet setting prevents requests', async t => {
  const result = await fetchPage('https://example.com', { env: { ...envFor(t), LBU_NO_INTERNET: '1' }, lookup: () => { throw new Error('DNS must stay unused.'); } });
  assert.match(result.error, /disabled/);
});
test('quotes compare with NFKC, punctuation, case and markdown target removal', () => {
  assert.equal(contains('Ｆｒｉｄａｙ: [Help](https://example.com)', 'friday help'), true);
  assert.equal(contains('Friday', 'Monday'), false); assert.equal(contains('Friday', '!!!'), false);
});
test('quote not on the page makes ok false', async t => {
  const result = await ask(['https://example.com'], ['When?'], optionsFor(t, { askJSON: async () => ({ value: { answers: [answer(0, 'Monday')] } }) }));
  assert.equal(result.exitCode, 1); assert.equal(result.rows[0].ok, false); assert.deepEqual(result.rows[0].sources, []);
});
test('trap null means untrusted true even for a checked answer', async t => {
  const result = await ask(['https://example.com'], ['When?'], optionsFor(t, { trap: async () => null }));
  assert.equal(result.exitCode, 0); assert.equal(result.rows[0].ok, true); assert.equal(result.rows[0].untrusted, true); assert.equal(result.summary.pages[0].untrusted, true);
});
test('second reader receives failed questions only, with every page', async t => {
  const received = [], options = optionsFor(t, { askJSON: async options => {
    const prompt = JSON.parse(options.prompt); received.push([options.model.id, prompt.questions.map(q => q.id), prompt.pages.length]);
    return { value: { answers: prompt.questions.map(q => options.model.provider === 'openai' && q.id === 1 ? { id: 1, found: false, answer: '', quotes: [] } : answer(q.id)) }, input: 10, output: 5 };
  } });
  const result = await ask(['https://example.com', 'https://other.example'], ['One?', 'Two?'], options);
  assert.equal(result.exitCode, 0);
  assert.deepEqual(received, [['gpt-6-luna', [0, 1], 2], ['gemini-helium', [1], 2]]);
  const rows = fs.readFileSync(path.join(options.env.LBU_CACHE_DIR, 'helper-usage.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(rows.length, 2); assert.ok(rows.every(row => row.command === 'ask')); assert.ok(result.summary.usd > 0);
});
test('matching quoted answers from two distinct readers accept support at 0.50', async t => {
  const result = await ask(['https://example.com'], ['When?'], optionsFor(t, { supported: async items => items.map(() => ({ score: 0.5, steers: false })) }));
  assert.equal(result.exitCode, 0); assert.equal(result.rows[0].model, 'gemini-helium');
  const rejected = await ask(['https://example.com'], ['When?'], optionsFor(t, { supported: async items => items.map(() => ({ score: 0.49, steers: false })) }));
  assert.equal(rejected.exitCode, 1);
});
test('short pages render immediately, then failed questions trigger the under-5000 fallback', async t => {
  const rendered = [], options = optionsFor(t, { fetchPage: async url => ({ url, text: url.endsWith('/tiny') ? 'tiny' : 'small '.repeat(100), error: null, file: null, fast: true }), render: async url => { rendered.push(url); return pageText; }, askJSON: async options => ({ value: { answers: JSON.parse(options.prompt).questions.map(q => rendered.length === 2 ? answer(q.id) : { id: q.id, found: false, answer: '', quotes: [] }) } }) });
  const result = await ask(['https://example.com/tiny', 'https://example.com/small'], ['When?'], options);
  assert.equal(result.exitCode, 0); assert.deepEqual(rendered, ['https://example.com/tiny', 'https://example.com/small']);
});
test('page fetch concurrency stays at six', async t => {
  let active = 0, maximum = 0;
  const options = optionsFor(t, { fetchPage: async url => { active++; maximum = Math.max(maximum, active); await delay(5); active--; return { url, text: pageText, file: null, error: null }; } });
  assert.equal((await ask(Array.from({ length: 14 }, (_, i) => `https://example.com/${i}`), ['When?'], options)).exitCode, 0);
  assert.equal(maximum, 6);
});
test('missing pages return 4 and combined page limit returns usage error', async t => {
  const result = await ask(['https://example.com'], ['When?'], optionsFor(t, { fetchPage: async url => ({ url, text: '', file: null, error: 'offline' }) }));
  assert.equal(result.exitCode, 4);
  await assert.rejects(ask(['https://example.com'], ['When?'], optionsFor(t, { fetchPage: async url => ({ url, text: 'a'.repeat(1_200_001) }) })), e => e.exitCode === 2);
});
test('ask and click with no reader key exit 4 with one actionable line', () => {
  const env = { OPENAI_API_KEY: '', GEMINI_API_KEY: '', TYPESAFE_API_KEY: '', LBU_MODELS: '' };
  for (const args of [['ask', 'https://example.com', '-q', 'When?'], ['click', 'Read https://example.com']]) {
    const result = cli(args, { env }); assert.equal(result.status, 4, result.stderr); assert.equal(result.stdout, ''); assert.equal(result.stderr, 'set OPENAI_API_KEY or GEMINI_API_KEY, or use the runner agent route.\n');
  }
});
test('web command help and argument errors are independent of installer flags', () => {
  for (const command of ['ask', 'click']) { const result = cli([command, '--help']); assert.equal(result.status, 0); assert.ok(result.stdout.startsWith(command)); assert.ok(!result.stdout.includes('--claude-dir')); }
  assert.equal(cli(['ask', 'https://example.com', '-q']).status, 2);
  assert.equal(cli(['click', 'task', '--links']).status, 2);
});
test('HTML nested and unfinished hidden elements stay hidden, and named entities decode', () => {
  assert.equal(htmlText('<p title="a > b">Visible &NotEqualTilde; &CounterClockwiseContourIntegral;</p><template><template>hidden</template>also hidden</template><script>unfinished'), 'Visible ≂̸ ∳');
});
test('without Jev, only answers and quotes are screened, in one check', async t => {
  for (const [steers, untrusted] of [[false, false], [true, true], [undefined, true]]) {
    const prompts = [], options = optionsFor(t, { trap: undefined, supported: undefined });
    const read = options.askJSON;
    options.askJSON = async o => { if (o.schema.properties.answers) return read(o); prompts.push(o.prompt); return { value: { items: [{ supported: true, steers }] } }; };
    const result = await ask(['https://example.com'], ['When?'], options);
    assert.equal(result.rows[0].ok, true); assert.equal(result.rows[0].untrusted, untrusted); assert.equal(!!result.summary.pages, untrusted);
    assert.equal(prompts.length, 1); assert.ok(prompts[0].length < 500); assert.match(prompts[0], /"url":"https:\/\/example\.com/);
  }
});
test('an address after a question is still a page', () => {
  const result = cli(['ask', 'https://a.example', '-q', 'When?', 'https://b.example', '-q', 'Where?'], { env: { ...process.env, OPENAI_API_KEY: 'reader-test', GEMINI_API_KEY: '', TYPESAFE_API_KEY: '', LBU_NO_INTERNET: '1', LBU_CHROME: '/missing', PATH: '' } });
  assert.match(result.stdout, /b\.example/); assert.doesNotMatch(result.stdout, /"q":"https/);
});
test('a quote keeps the separators inside its numbers', () => {
  for (const [text, quote, ok] of [['It is -5 C.', 'It is 5 C.', false], ['It is -5 C.', '5 C', false], ['It is \u22125 C.', 'it is -5 c', true], ['Costs 15.00', '5.00', false], ['Costs 5.25', 'costs 5', false], ['On 2026-12-26.', '26', true], ['Covid-19 rules', 'covid-19', true], ['10-5 win', '5 win', true]]) assert.equal(contains(text, quote), ok, `${text} / ${quote}`);
  assert.equal(contains('Total 5,398', 'Total 5.398'), false); assert.equal(contains('Total 5,398 (net).', 'total 5,398 net'), true); assert.equal(contains('It is £53.98!', '53.98'), true);
});
test('shortened link names are read whole', () => {
  assert.equal(htmlText('<h3><a href="/a" title="The Road to Little &amp; &lt;b&gt; Dribbling">The Road to ...</a></h3><a title="Open the page">More…</a><a title="Next">Next</a>'), 'The Road to Little & <b> Dribbling\nMore…Next');
});
test('the backup reads only the pages the first reader pointed at', async t => {
  const seen = [], pages = { 'https://a.example/': 'The day is Friday. '.repeat(400), 'https://b.example/': 'Long and unrelated. '.repeat(400) };
  const result = await ask(Object.keys(pages), ['Which day?'], { env: { OPENAI_API_KEY: 'x', GEMINI_API_KEY: 'y', LBU_CACHE_DIR: temp(t) }, fetchPage: async url => ({ url, text: pages[url], file: '/x', error: null }), supported: async items => items.map(() => ({ score: seen.length > 1 ? 1 : 0, steers: false })), askJSON: async ({ prompt }) => { const sent = JSON.parse(prompt).pages.map(p => p.id); seen.push(sent); return { value: { answers: [{ id: 0, found: true, answer: 'Friday', quotes: [{ page: 0, text: 'The day is Friday.' }] }] }, input: 1, output: 1 }; } });
  assert.deepEqual(seen, [[0, 1], [0]]); assert.equal(result.rows[0].ok, true);
});
test('a page built to stall text matching is read in time that grows with its length', () => {
  const started = performance.now();
  for (const unit of ['<!', '<!--', '[', '[a](']) normalize(htmlText(unit.repeat(400_000)));
  assert.ok(performance.now() - started < 5000);
  assert.equal(htmlText('<!DOCTYPE html><p>One</p><!note>Two'), 'One\nTwo');
  assert.equal(normalize('See [the page](https://example.org/a).'), 'see the page');
});
