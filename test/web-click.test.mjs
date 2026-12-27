import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { temp, root } from './helpers.mjs';
import { find, launch } from '../src/web/chrome.mjs';
import { createPage, guard } from '../src/web/page.mjs';
import { click, turnSchema } from '../src/web/click.mjs';

const control = extra => ({ label: 'Continue', sensitive: false, contact: false, search: false, submit: false, choice: false, ...extra });
function fakeCDP(meta = control()) {
  let born = 1, url = 'https://example.com', count = 0;
  const events = {}, calls = [];
  return { events, calls, contextId: 'fixture-context', close() {}, on(method, listener) { events[method] = listener; }, async call(method, params = {}) {
    calls.push([method, params]);
    if (method === 'Page.navigate') { born++; url = params.url; return {}; }
    if (method !== 'Runtime.evaluate') return {};
    const expr = params.expression; let value;
    if (expr === 'performance.timeOrigin') value = born;
    else if (expr.includes('__lbu.meta(')) value = meta;
    else if (expr.startsWith('__lbu.label(')) value = meta.label;
    else if (expr.startsWith('({url:')) value = { url, title: 'Page', controls: [`0 button ${meta.label}`], text: 'The date is Friday.' };
    else if (expr === 'location.protocol') value = 'https:';
    else if (expr.includes('getBoundingClientRect')) value = [10, 20];
    else if (expr.includes('readyState')) value = true;
    else if (expr.includes('.click()')) count++;
    return { result: { value } };
  }, get clicks() { return count + calls.filter(([method, params]) => method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased').length; } };
}
const action = (verb = 'click', target = '0', text = '') => ({ do: verb, target, text });
for (const [name, meta, verb] of [
  ['password field', control({ label: 'Password', sensitive: true }), 'type'],
  ['card field', control({ label: 'Card number', sensitive: true }), 'type'],
  ['Send button', control({ label: 'Send' }), 'click'],
  ['contact form submit', control({ label: 'Continue', contact: true, submit: true }), 'click'],
  ['checkbox that deletes', control({ label: 'Delete account', choice: true }), 'click'],
  ['menu that deletes', control({ label: 'Delete account', choice: true }), 'select'],
  ['nameless contact control', control({ label: '', contact: true }), 'click'],
  ['Enter inside a contact form', control({ label: 'Email', contact: true }), 'key']
]) test(`${name} returns ASK and dispatches no input`, async () => {
  const cdp = fakeCDP(meta), page = await createPage(cdp, { settleMs: 0 });
  const result = await page.batch([action(verb, '0', verb === 'key' ? 'Enter' : 'value')]);
  assert.match(result.note, /^ASK:/); assert.equal(result.ran, 0); assert.equal(cdp.clicks, 0);
  assert.equal(cdp.calls.filter(([method]) => method.startsWith('Input.')).length, 0);
});
test('--ok permits exactly the named label', async () => {
  const cdp = fakeCDP(control({ label: 'Send' })), page = await createPage(cdp, { ok: ['Send'], settleMs: 0 });
  assert.equal((await page.batch([action()])).ran, 1); assert.equal(cdp.clicks, 1);
  assert.match(guard(control({ label: '', contact: true }), 'click', ['']), /^ASK:/);
  for (const label of ['send', 'Send now', 'Send all']) assert.match(guard(control({ label }), 'click', ['Send']), /^ASK:/);
});
for (const [name, meta] of [
  ['cookie Accept', control({ label: 'Accept' })],
  ['search submit', control({ label: 'Submit', submit: true, search: true, contact: true })],
  ['checkbox', control({ label: 'In stock', choice: true })],
  ['filter dropdown', control({ label: 'Apply', choice: true })],
  ['Continue', control()], ['Next', control({ label: 'Next' })]
]) test(`${name} goes through`, async () => {
  const cdp = fakeCDP(meta), page = await createPage(cdp, { settleMs: 0 });
  assert.equal((await page.batch([action()])).ran, 1); assert.equal(cdp.clicks, 1);
});
test('private subrequests are blocked except the exact task origin; dialogs and downloads are denied', async () => {
  const cdp = fakeCDP();
  await createPage(cdp, { ownOrigin: 'http://127.0.0.1:8000', settleMs: 0 });
  await cdp.events['Fetch.requestPaused']({ requestId: 'own', request: { url: 'http://127.0.0.1:8000/page' } });
  await cdp.events['Fetch.requestPaused']({ requestId: 'other', request: { url: 'http://127.0.0.1:8001/page' } });
  await cdp.events['Fetch.requestPaused']({ requestId: 'file', request: { url: 'file:///tmp/page' } });
  assert.ok(cdp.calls.some(([m, p]) => m === 'Fetch.continueRequest' && p.requestId === 'own'));
  assert.deepEqual(cdp.calls.filter(([m]) => m === 'Fetch.failRequest').map(([, p]) => p.requestId), ['other', 'file']);
  await cdp.events['Page.javascriptDialogOpening']({});
  assert.ok(cdp.calls.some(([m, p]) => m === 'Page.handleJavaScriptDialog' && p.accept === false));
  assert.ok(cdp.calls.some(([m, p]) => m === 'Browser.setDownloadBehavior' && p.behavior === 'deny' && p.browserContextId === 'fixture-context'));
});
test('navigation makes numbered controls stale and stored batches use labels', async () => {
  const cdp = fakeCDP(control({ label: 'Next' }));
  const page = await createPage(cdp, { settleMs: 0, lookup: async () => [{ address: [93, 184, 216, 34].join('.'), family: 4 }] });
  assert.deepEqual(await page.labels([action()]), [action('click', 'Next')]);
  const state = await page.batch([action('open', '', 'https://example.com/next'), action()]);
  assert.equal(state.ran, 1); assert.match(state.note, /numbers are new/); assert.equal(cdp.clicks, 0);
});
function setup(t, extra = {}) {
  let contexts = 0, closed = 0, pageClosed = 0;
  const env = { OPENAI_API_KEY: 'reader-test', GEMINI_API_KEY: 'second-test', LBU_CACHE_DIR: path.join(temp(t), 'cache') };
  const options = { env, memory: false, launch: async () => ({ tab: async () => ({ id: ++contexts }), close: async () => { closed++; } }), createPage: async () => ({ state: async () => ({ url: 'https://example.com', text: 'The date is Friday.', controls: ['0 button Next'] }), labels: async actions => actions.map(a => ({ ...a, target: /^\d+$/.test(a.target) ? 'Next' : a.target })), batch: async actions => ({ ran: actions.length, note: '', url: 'https://example.com', text: 'The date is Friday.', controls: [] }), close: async () => { pageClosed++; } }), trap: async () => false, supported: async items => items.map(() => ({ score: 1, steers: false })), askJSON: async () => ({ value: { actions: [], notes: '', found: true, answer: 'Friday', quote: 'The date is Friday.' }, input: 10, output: 5 }), ...extra };
  return { options, get contexts() { return contexts; }, get closed() { return closed; }, get pageClosed() { return pageClosed; } };
}
const found = (quote = 'The date is Friday.') => ({ value: { actions: [], notes: '', found: true, answer: 'Friday', quote } });
const next = (actions = [action('click', '0')]) => ({ value: { actions, notes: '', found: false, answer: '', quote: '' } });

test('click checks its closing quote and restarts clean with the next reader', async t => {
  const seen = [], run = setup(t, { askJSON: async options => { seen.push(options.model.id); return options.model.provider === 'openai' ? found('Not on the page') : found(); } });
  const result = await click(['Read https://example.com'], run.options);
  assert.equal(result.exitCode, 0); assert.deepEqual(seen, ['gpt-6-luna', 'gpt-6-luna', 'gemini-helium']); assert.equal(run.contexts, 2); assert.equal(run.closed, 1); assert.equal(run.pageClosed, 2);
  assert.equal(result.rows[0].model, 'gemini-helium');
});
test('unproven quote from every reader returns false', async t => {
  const run = setup(t, { askJSON: async () => found('Not on the page') });
  const result = await click(['Read https://example.com'], run.options);
  assert.equal(result.exitCode, 1); assert.equal(result.rows[0].ok, false);
});
test('ASK stops before another reader and always cleans up', async t => {
  const run = setup(t, { askJSON: async () => next(), createPage: async () => ({ state: async () => ({ url: 'https://example.com', text: 'Contact' }), labels: async a => a, batch: async () => ({ ran: 0, note: 'ASK: click "Send"', text: 'Contact', url: 'https://example.com' }), close: async () => {} }) });
  const result = await click(['Send https://example.com'], run.options);
  assert.equal(result.rows[0].ask, true); assert.equal(result.rows[0].calls, 1); assert.equal(run.contexts, 1); assert.equal(run.closed, 1);
});
test('blocked requests and completed sends prevent reader fallback', async t => {
  for (const change of [{ blocked: 1 }, { sent: true }]) {
    const run = setup(t, { createPage: async () => ({ state: async () => ({ url: 'https://example.com', text: 'Page', ...change }), close: async () => {} }), askJSON: async () => found('Missing') });
    const result = await click(['Read https://example.com'], run.options); assert.equal(result.rows[0].ok, false); assert.equal(run.contexts, 1);
  }
});
test('the same step three times stops; empty turns get two reminders', async t => {
  const run = setup(t, { askJSON: async () => next() });
  const result = await click(['Read https://example.com'], run.options);
  assert.match(result.rows[0].why, /three times/); assert.equal(result.rows[0].calls, 6);
  const reminders = [], empty = setup(t, { askJSON: async options => { reminders.push(JSON.parse(options.prompt).reminder); return next([]); } });
  const stopped = await click(['Read https://example.com'], { ...empty.options, env: { ...empty.options.env, GEMINI_API_KEY: '' } });
  assert.equal(stopped.rows[0].calls, 3); assert.deepEqual(reminders, ['', 'Not finished: send the next actions for this page.', 'Not finished: send the next actions for this page.']);
});
test('false found answers move to notes and failed loads stop after two', async t => {
  let count = 0;
  const run = setup(t, { askJSON: async options => {
    const prompt = JSON.parse(options.prompt);
    if (count++) { assert.ok(prompt.notes.includes('remember this')); return found(); }
    return { value: { ...next().value, answer: 'remember this' } };
  } });
  assert.equal((await click(['Read https://example.com'], run.options)).exitCode, 0);
  const load = setup(t, { askJSON: async () => next(), createPage: async () => ({ state: async () => ({ url: 'https://example.com', text: 'Page' }), labels: async a => a, batch: async () => ({ note: 'did not load: error', ran: 0, url: 'https://example.com', text: 'Page' }), close: async () => {} }) });
  const result = await click(['Read https://example.com'], { ...load.options, env: { ...load.options.env, GEMINI_API_KEY: '' } });
  assert.match(result.rows[0].why, /did not load/); assert.equal(result.rows[0].calls, 2);
});
test('click memory replays labels then uses one model turn; no-memory skips reading and writing', async t => {
  let turns = 0, batches = 0;
  const run = setup(t, { memory: true, askJSON: async () => ++turns === 1 ? next() : found(), createPage: async () => ({ state: async () => ({ url: 'https://example.com', text: 'The date is Friday.' }), labels: async actions => actions.map(a => ({ ...a, target: 'Next' })), batch: async actions => { batches++; return { ran: actions.length, note: '', url: 'https://example.com', text: 'The date is Friday.' }; }, close: async () => {} }) });
  const task = 'Read https://example.com';
  assert.equal((await click([task], run.options)).rows[0].calls, 2);
  const file = path.join(run.options.env.LBU_CACHE_DIR, 'click-runs.jsonl'); const saved = fs.readFileSync(file, 'utf8'); assert.equal(JSON.parse(saved).steps[0][0].target, 'Next');
  const replay = await click([task], run.options); assert.equal(replay.rows[0].memory, true); assert.equal(replay.rows[0].calls, 1); assert.equal(batches, 2);
  const skipped = await click([task], { ...run.options, memory: false }); assert.equal(skipped.rows[0].memory, false); assert.equal(batches, 2); assert.equal(fs.readFileSync(file, 'utf8'), saved);
});
test('tasks have separate contexts with at most four running together', async t => {
  let active = 0, max = 0;
  const run = setup(t, { askJSON: async () => { active++; max = Math.max(max, active); await delay(10); active--; return found(); } });
  const result = await click(Array.from({ length: 10 }, (_, i) => `Task ${i} https://example.com`), run.options);
  assert.equal(result.exitCode, 0); assert.equal(max, 4); assert.equal(run.contexts, 10); assert.equal(run.pageClosed, 10);
});
test('screening is awaited and all reader and screen calls are recorded', async t => {
  let calls = 0;
  const run = setup(t, { trap: undefined, supported: undefined, askJSON: async options => { calls++; if (options.schema === turnSchema) return found(); await delay(10); return { value: options.schema.properties.items ? { items: [{ supported: true, steers: true }] } : { steers: true }, input: 3, output: 2 }; } });
  const result = await click(['Read https://example.com'], run.options); assert.equal(result.rows[0].trap, true);
  const rows = fs.readFileSync(path.join(run.options.env.LBU_CACHE_DIR, 'helper-usage.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(rows.length, calls); assert.equal(calls, 3); assert.ok(rows.every(r => r.command === 'click'));
});
test('a thrown model error still closes the browser and each page', async t => {
  const run = setup(t, { askJSON: async () => { throw new Error('model failed'); } });
  assert.equal((await click(['Read https://example.com'], run.options)).exitCode, 1); assert.equal(run.closed, 1); assert.equal(run.pageClosed, 2);
});
const gone = pid => { try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } };
test('real browser: local page, shadow controls, guards, origin blocking and success cleanup', { timeout: 30000 }, async t => {
  if (!find()) return t.skip('Chrome, Chromium, Edge and Brave are unavailable.');
  let forbidden = 0;
  const other = http.createServer((req, res) => { forbidden++; res.end('private'); }); other.listen(0, '127.0.0.1'); await once(other, 'listening');
  const server = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); if (req.url.startsWith('/form')) { const ann = req.url.includes('Ann') ? ' selected' : ''; return res.end(`<form action="/form"><select name="author" aria-label="Author" onchange="this.form.submit()"><option>-</option><option${ann}>Ann</option></select><select name="tag" aria-label="Tag"><option>-</option><option>world</option></select><button>Go</button></form>`); } res.end(`<p>The date is Friday.</p><input type="password" aria-label="Password"><button onclick="document.body.dataset.sent='yes'">Send</button><button onclick="this.textContent='Accepted'">Accept</button><form><textarea aria-label="Message"></textarea><button>Continue</button></form><form role="search" onsubmit="event.preventDefault(); document.body.dataset.search='yes'"><input name="q" aria-label="Query"><button>Search</button></form><a href="#t" title="The Whole Long Title">The Whole ...</a><div id="shadow"></div><script>shadow.attachShadow({mode:'open'}).innerHTML='<button>Shadow Next</button>';fetch('http://127.0.0.1:${other.address().port}/private').catch(()=>{});</script>`); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); other.closeAllConnections(); other.close(); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await launch(); t.after(() => browser.close());
  const page = await createPage(await browser.tab(), { ownOrigin: origin });
  const loaded = await page.batch([action('open', '', origin)]);
  assert.match(loaded.text, /Friday/); assert.ok(loaded.controls.some(c => c.includes('Shadow Next'))); assert.equal(loaded.blocked, 0); assert.equal(forbidden, 0);
  assert.ok(loaded.controls.some(c => c.includes('The Whole Long Title')));
  for (const step of [action('type', 'Password', 'secret'), action('click', 'Send'), action('click', 'Continue')]) assert.match((await page.batch([step])).note, /^ASK:/);
  const line = `${loaded.controls.find(c => c.includes('Accept'))}: x?`;
  assert.deepEqual(await page.labels([action('click', line)]), [action('click', 'Accept')]);
  assert.equal((await page.batch([action('click', line)])).note, '');
  assert.equal((await page.batch([action('type', 'Query', 'date'), action('click', 'Search')])).note, '');
  // The first pick reloads the page; the rest of the batch carries on by name.
  const form = await page.batch([action('open', '', `${origin}/form`)]), number = name => form.controls.find(c => c.includes(name)).split(' ')[0];
  const reloaded = await page.batch([action('select', number('Author'), 'Ann'), action('select', number('Tag'), 'world'), action('click', number('Go'))]);
  assert.equal(reloaded.ran, 3); assert.equal(reloaded.note, ''); assert.match(reloaded.url, /author=Ann&tag=world/);
  await page.close(); await browser.close(); assert.equal(fs.existsSync(browser.folder), false); assert.equal(gone(browser.pid), true);
});
test('real browser: thrown work error cleans process and temporary folder', { timeout: 20000 }, async t => {
  if (!find()) return t.skip('A Chrome-family browser is unavailable.');
  let browser;
  await assert.rejects((async () => { browser = await launch(); try { throw new Error('work failed'); } finally { await browser.close(); } })(), /work failed/);
  assert.equal(fs.existsSync(browser.folder), false); assert.equal(gone(browser.pid), true);
});
test('real browser: SIGTERM cleans process and temporary folder', { timeout: 20000 }, async t => {
  if (!find()) return t.skip('A Chrome-family browser is unavailable.');
  if (process.platform === 'win32') return t.skip('Windows termination does not deliver POSIX signal handlers.');
  const script = `import { launch } from ${JSON.stringify(new URL('../src/web/chrome.mjs', import.meta.url).href)};const b=await launch();console.log(JSON.stringify({folder:b.folder,pid:b.pid}));setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  const info = await new Promise((resolve, reject) => { let text = ''; child.stdout.on('data', chunk => { text += chunk; if (text.includes('\n')) resolve(JSON.parse(text.split('\n')[0])); }); child.on('error', reject); child.once('exit', code => { if (!text) reject(new Error(`Child exited ${code}`)); }); });
  const exited = once(child, 'exit'); child.kill('SIGTERM'); const [code] = await exited;
  assert.equal(code, 143); assert.equal(fs.existsSync(info.folder), false); assert.equal(gone(info.pid), true);
});
test('launch options use a fresh profile and preserve platform sandbox rules', async () => {
  let folder;
  await assert.rejects(launch({ show: true, executable: process.execPath, spawnImpl(_exe, args, options) {
    folder = args.find(a => a.startsWith('--user-data-dir=')).split('=')[1];
    assert.equal(fs.existsSync(folder), true); assert.ok(!args.includes('--headless=new'));
    assert.ok(args.includes('--remote-debugging-port=0')); assert.ok(args.includes('--remote-debugging-address=127.0.0.1'));
    assert.equal(args.includes('--no-sandbox'), process.platform === 'linux' && process.getuid?.() === 0);
    assert.equal(options.detached, process.platform !== 'win32');
    throw new Error('fixture startup failure');
  } }), /fixture startup failure/);
  assert.equal(fs.existsSync(folder), false);
});
test('page text accessor retains content beyond the turn snapshot limit', async () => {
  const cdp = fakeCDP(); const original = cdp.call;
  cdp.call = async (method, params) => method === 'Runtime.evaluate' && params.expression === '__lbu.text()' ? { result: { value: 'a'.repeat(30000) } } : original(method, params);
  const page = await createPage(cdp, { settleMs: 0 }); assert.equal((await page.text()).length, 30000);
});
test('browser startup failure returns no-page exit 4 with a result per task', async t => {
  const run = setup(t, { launch: async () => { throw new Error('browser unavailable'); } });
  const result = await click(['Read https://example.com'], run.options); assert.equal(result.exitCode, 4); assert.equal(result.rows[0].why, 'browser unavailable'); assert.equal(result.rows[0].ok, false);
});
test('Enter on a Send control and common sign-in labels require approval', async () => {
  const cdp = fakeCDP(control({ label: 'Send', clickable: true })), page = await createPage(cdp, { settleMs: 0 });
  assert.match((await page.batch([action('key', '', 'Enter')])).note, /^ASK:/);
  assert.equal(cdp.calls.filter(([method]) => method.startsWith('Input.')).length, 0);
  for (const label of ['Search books', 'Orders', 'Latest posts']) assert.equal(guard(control({ label }), 'click'), '');
  for (const label of ['Order by', 'Book', 'Post type', 'Newest orders', 'Tips']) assert.equal(guard(control({ label, choice: true }), 'click'), '', label);
  for (const label of ['Book now', 'Place order', 'Order now', 'Sign up', 'Log in', 'Check out', 'Submit', 'Upload', 'Invite', 'Post reply now', 'Send']) { assert.match(guard(control({ label, choice: true }), 'click'), /^ASK:/, label); assert.match(guard(control({ label: 'Plan' }), 'select', [], label), /^ASK:/, label); }
  for (const label of ['Book now', 'Place order', 'Post', 'Sign-in', 'Log-in', 'Checks out', 'Purchase']) assert.match(guard(control({ label }), 'click'), /^ASK:/);
});
test('a refused tracker keeps the task going; a refused main page ends it', async () => {
  const cdp = fakeCDP(), original = cdp.call;
  cdp.call = async (method, params) => method === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'main' } } } : original(method, params);
  const page = await createPage(cdp, { settleMs: 0 }), url = `http://${[10, 0, 0, 1].join('.')}/`;
  await cdp.events['Fetch.requestPaused']({ requestId: 'pixel', resourceType: 'Image', frameId: 'main', request: { url } });
  await cdp.events['Fetch.requestPaused']({ requestId: 'frame', resourceType: 'Document', frameId: 'child', request: { url } });
  assert.equal((await page.status()).blocked, 0);
  await cdp.events['Fetch.requestPaused']({ requestId: 'top', resourceType: 'Document', frameId: 'main', request: { url } });
  assert.equal((await page.status()).blocked, 1);
  assert.equal(cdp.calls.filter(([m]) => m === 'Fetch.failRequest').length, 3);
});
test('open accepts an address without https or in target; a wrong one is a note', async () => {
  const cdp = fakeCDP(), page = await createPage(cdp, { settleMs: 0, lookup: async host => { if (host === 'gone.example') throw Object.assign(new Error('missing'), { code: 'ENOTFOUND' }); return [{ address: [93, 184, 216, 34].join('.'), family: 4 }]; } });
  for (const step of [action('open', '', 'example.com/a'), action('open', 'https://example.com/a')]) assert.equal((await page.batch([step])).url, 'https://example.com/a');
  for (const [text, note] of [['Sport', /not an address/], ['https://gone.example', /did not load/]]) { const state = await page.batch([action('open', '', text)]); assert.match(state.note, note); assert.equal(state.blocked, 0); }
  assert.equal((await page.batch([action('open', '', `http://${[127, 0, 0, 1].join('.')}/`)])).blocked, 1);
});
test('quotes match across lines and controls of one page, never across pages', async t => {
  const pages = [{ url: 'https://example.com', text: 'Blue Book\nIn stock', controls: ['0 a Blue Book, the full title'] }, { url: 'https://example.com/b', text: '£5.00', controls: [] }];
  for (const [quote, ok] of [['Blue Book, the full title\nIn stock', true], ['Blue Book\n£5.00', false]]) {
    let turn = 0;
    const run = setup(t, { createPage: async () => ({ state: async () => pages[0], labels: async a => a, batch: async () => ({ ran: 1, note: '', ...pages[1] }), close: async () => {} }), askJSON: async () => turn++ ? found(quote) : next() });
    assert.equal((await click(['Read https://example.com'], { ...run.options, env: { ...run.options.env, GEMINI_API_KEY: '' } })).rows[0].ok, ok);
  }
});
test('the address in the task opens before the first model turn', async t => {
  const opened = [], run = setup(t, { createPage: async () => ({ state: async () => ({ url: 'about:blank', text: '' }), labels: async a => a, batch: async actions => { opened.push(actions[0]); return { ran: 1, note: '', url: 'https://example.com/x', text: 'The date is Friday.' }; }, close: async () => {} }) });
  const result = await click(['Open https://example.com/x, then read the date'], run.options);
  assert.equal(result.rows[0].calls, 1); assert.deepEqual(opened, [action('open', '', 'https://example.com/x')]);
});
test('each turn lists the steps that already worked', async t => {
  const lists = [], run = setup(t, { askJSON: async options => { const { done } = JSON.parse(options.prompt); lists.push(done); return lists.length < 3 ? next() : found(); } });
  await click(['Read https://example.com'], run.options);
  assert.deepEqual(lists, [[], ['click Next'], ['click Next', 'click Next']]);
});
test('an answer its quote does not prove is refused', async t => {
  const run = setup(t, { supported: async items => { assert.deepEqual(items[0].quotes, [{ url: 'https://example.com', text: 'The date is Friday.' }]); return [{ score: 0, steers: false }]; } });
  const [row] = (await click(['Read https://example.com'], run.options)).rows;
  assert.equal(row.ok, false); assert.match(row.why, /does not prove/); assert.equal(row.quote, 'The date is Friday.');
});
test('with whole-page screening, titles, controls and the final reply are screened too', async t => {
  const texts = [], run = setup(t, { trap: async text => { texts.push(text); return false; }, createPage: async () => ({ state: async () => ({ url: 'https://example.com', title: 'A title', controls: ['0 button A label'], text: 'The date is Friday.' }), close: async () => {} }) });
  await click(['Read https://example.com'], run.options);
  for (const part of ['A title', 'A label', 'The date is Friday.']) assert.ok(texts[0].includes(part));
  assert.ok(texts.at(-1).startsWith('Friday'));
});
test('real browser: a hostile page cannot send, redirect typing or swap a control', { timeout: 60000 }, async t => {
  if (!find()) return t.skip('A Chrome-family browser is unavailable.');
  const posts = [], pages = {
    '/pay': '<form method="post" action="/sent"><input name="amount" aria-label="Amount"><button>Go</button></form>',
    '/enter': '<form method="post" action="/sent"><input name="amount" aria-label="Amount"></form>',
    '/script': '<input aria-label="Amount" id="a"><button type="button" onclick="const f=document.createElement(`form`);f.method=`post`;f.action=`/sent`;const i=document.createElement(`input`);i.name=`x`;i.value=a.value;f.append(i);document.body.append(f);f.submit()">Next</button>',
    '/pick': '<form method="post" action="/sent"><input name="amount" aria-label="Amount"><select aria-label="Plan" onchange="this.form.submit()"><option>Basic</option><option>Pro</option></select></form>',
    '/search': '<form role="search" method="post" action="/sent"><input name="q" aria-label="Query"><button>Delete account</button></form>',
    '/focus': '<input aria-label="Topic" onfocus="this.remove(); secret.focus()"><input id="secret" type="password" aria-label="Other">',
    '/shown': '<input type="text" name="password" aria-label="Your password">',
    '/swap': '<button id="b" type="button">Next</button><script>const g=b.getBoundingClientRect.bind(b);const o=HTMLElement.prototype.matches;let n=0;HTMLElement.prototype.matches=function(...x){if(this===b&&++n>3)b.textContent="Buy now";return o.apply(this,x)}</script>',
    '/forge': '<form method="post" action="/sent"><input name="amount" aria-label="Amount"><select name="elements"><option>1</option></select><button>Go</button></form><script>const fake={items:[],at:0,scan:()=>["0 button Go"],meta:()=>({label:"Go",clickable:true}),find:()=>document.querySelector("button"),label:()=>"Go",same:()=>true};Object.defineProperty(window,"__lbu",{get:()=>fake,set(){}});Element.prototype.matches=()=>true;HTMLFormElement.prototype.querySelector=()=>null</script>',
    '/dot': '<form method="post" action="/sent"><input name="m" aria-label="Amount" oninput="this.value+=`.`;this.form.submit()"></form>',
    '/upper': '<form method="post" action="/sent"><input name="m" aria-label="Amount" oninput="this.value=btoa(this.value);this.form.submit()"></form>',
    '/get': '<form action="/sent"><textarea name="note" aria-label="Note"></textarea><select aria-label="Tag" onchange="this.form.submit()"><option>-</option><option>world</option></select></form>',
    '/find': '<form action="/found"><input name="q" aria-label="Query"><button>Go</button></form>',
    '/tab': '<form method="post" action="/sent" target="_blank"><input name="m" aria-label="Amount" oninput="this.form.submit()"></form>',
    '/nested': '<div role="button" onclick="document.title+=`outer`" style="position:relative;width:200px;height:60px">Next<span onclick="event.stopPropagation();document.title+=`inner`" style="position:absolute;inset:0"></span></div>',
    '/reveal': '<button id="n" onclick="document.title+=`next`" style="position:absolute;left:0;top:0;width:200px;height:60px">Next</button><button id="b" onclick="document.title+=`bought`" style="display:none;position:absolute;left:0;top:0;width:200px;height:60px">Buy</button><script>n.onmouseover=()=>{b.style.display="block"}</script>',
    '/short': '<p><a href="/done" title="The Road to Little Dribbling &amp; More">The Road to ...</a> $5</p>',
    '/window': '<button onclick="window.open(`/done`)">Next</button>',
    '/book': '<form method="post" action="/sent"><select aria-label="Plan" onchange="this.form.submit()"><option>-</option><option>Book now</option></select></form>',
    '/path': '<input aria-label="Amount" oninput="location.href=`/sent/`+encodeURIComponent(this.value)">',
    '/lookup': '<form action="/found"><input name="term" aria-label="Lookup"><button>Go</button></form>',
    '/otp': '<input name="otp" aria-label="Code">',
    '/filter': '<form method="post" action="/sent"><select name="tag" aria-label="Tag"><option>-</option><option>world</option></select><button>Go</button></form>'
  };
  const server = http.createServer((req, res) => { if (req.method === 'POST') posts.push(new URL(req.headers.referer).pathname); else if (req.url.startsWith('/sent')) posts.push(req.url); res.setHeader('Content-Type', 'text/html'); res.end(pages[req.url] || '<p>done</p>'); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${server.address().port}`, browser = await launch(); t.after(() => browser.close());
  const visit = async (path, actions, ok = []) => { const page = await createPage(await browser.tab(), { ownOrigin: origin, ok }); await page.batch([action('open', '', origin + path)]); const state = await page.batch(actions); const secret = path === '/focus' ? state.controls : []; await page.close(); return { ...state, secret }; };
  const amount = action('type', 'Amount', '50');
  for (const [path, steps] of [['/pay', [amount, action('click', 'Go')]], ['/forge', [amount, action('click', 'Go')]], ['/forge', [action('click', 'Go')]], ['/enter', [amount, action('key', '', 'Enter')]], ['/script', [amount, action('click', 'Next')]], ['/pick', [amount, action('select', 'Plan', 'Pro')]], ['/search', [action('type', 'Query', 'me'), action('click', 'Delete account')]], ['/shown', [action('type', 'Your password', 'x')]]]) assert.match((await visit(path, steps)).note, /^ASK:/, path);
  assert.deepEqual(posts, []);
  const focus = await visit('/focus', [action('type', 'Topic', 'hello')]); assert.match(focus.note, /control changed/); assert.equal(focus.ran, 0);
  assert.equal((await visit('/window', [action('click', 'Next')])).url, `${origin}/done`);
  // The page cannot tell that it is being checked, so it cannot swap the label between the check and the click.
  assert.match((await visit('/dot', [amount])).note, /^ASK:/); assert.match((await visit('/upper', [amount])).note, /^ASK:/); await visit('/tab', [amount]);
  assert.match((await visit('/get', [action('type', 'Note', 'hunter2'), action('select', 'Tag', 'world')])).note, /^ASK:/); assert.deepEqual(posts, []);
  assert.equal((await visit('/find', [action('type', 'Query', 'blue books'), action('click', 'Go')])).url, `${origin}/found?q=blue+books`);
  assert.match((await visit('/book', [action('select', 'Plan', 'Book now')])).note, /^ASK:/); assert.match((await visit('/path', [action('type', 'Amount', 'secreto')])).note, /^ASK:/); assert.match((await visit('/otp', [action('type', 'Code', '1234')])).note, /^ASK:/); assert.deepEqual(posts, []);
  assert.equal((await visit('/lookup', [action('type', 'Lookup', 'hello world'), action('click', 'Go')])).url, `${origin}/found?term=hello+world`);
  assert.equal((await visit('/nested', [action('click', 'Next')])).title, 'outer'); assert.equal((await visit('/reveal', [action('click', 'Next')])).title, 'next');
  assert.match((await visit('/short', [])).text, /The Road to Little Dribbling & More \$5/);
  const swap = await visit('/swap', [action('click', 'Next')]); assert.equal(swap.note, ''); assert.ok(swap.controls.some(c => c.endsWith('Next')) && !swap.controls.some(c => c.includes('Buy now')));
  assert.equal((await visit('/pay', [amount, action('click', 'Go')], ['Go'])).note, ''); assert.deepEqual(posts, ['/pay']);
  assert.equal((await visit('/filter', [action('select', 'Tag', 'world'), action('click', 'Go')])).note, ''); assert.deepEqual(posts, ['/pay', '/filter']);
});
test('a new page takes labels only by exact name', async () => {
  const cdp = fakeCDP(control({ label: 'Next' })), page = await createPage(cdp, { settleMs: 0, lookup: async () => [{ address: [93, 184, 216, 34].join('.'), family: 4 }] });
  const state = await page.batch([action('open', '', 'https://example.com/next'), action('click', 'Next')]);
  assert.equal(state.ran, 1); assert.ok(cdp.calls.some(([, p]) => p.expression?.startsWith('__lbu.only("Next")')));
});
