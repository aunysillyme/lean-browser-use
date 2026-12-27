import { checkedURL, fullName } from './fetch.mjs';
import { sleep } from './chrome.mjs';

const risky = /\b(send(?:s|ing)?|post(?:ing)?|publish(?:es|ing)?|repl(?:y|ies)|buys?|purchases?|pays?|order|checks?[\s-]?out|book|deletes?|removes?|submits?|subscribes?|unsubscribes?|signs?[\s-]?up|signs?[\s-]?in|logs?[\s-]?in|confirms?|transfers?|invites?|uploads?|donat(?:e|es|ing|ion)|reserve|invest|withdraw|pledge|tip|bid|authori[sz]es?)\b/i;
// A box, option or tab is usually a filter ("Order by", "Book", "Post"); these words mean an action there too.
const riskyChoice = /\b(send(?:s|ing)?|publish(?:es|ing)?|buys?|purchases?|pay(?:s|ing)?|deletes?|removes?|submits?|subscribes?|unsubscribes?|signs?[\s-]?up|signs?[\s-]?in|logs?[\s-]?in|checks?[\s-]?out|confirms?|transfers?|invites?|uploads?|donat(?:e|es|ing|ion)|reserve|invest|withdraw|pledge|authori[sz]es?|(?:book|order|post|reply|bid|tip)\s+(?:now|this|it|today|a|an|my)|(?:place|make|send)\s+(?:an?\s+|my\s+|the\s+|your\s+)?(?:order|bid|booking|post|reply))\b/i;
export function guard(control, verb, ok = [], option = '') {
  const allowed = !!control.label && ok.includes(control.label);
  if (control.sensitive) return 'ASK: a password or card field';
  const sends = (control.contact || control.filled) && !control.search;
  if (verb === 'key' && (sends || control.clickable && risky.test(control.label)) && !allowed) return `ASK: press Enter in "${control.label || 'a field with no name'}"`;
  const label = control.search && control.submit ? control.label.replace(/\bsubmit\b/i, '') : control.label;
  if ((verb === 'select' || verb === 'click' && control.choice) && riskyChoice.test(`${control.label} ${option}`) && !allowed) return `ASK: ${verb} "${control.label || 'a control with no name'}"`;
  const risk = verb === 'click' && !control.choice && (risky.test(label) || sends && (control.submit || !label));
  return risk && !allowed ? `ASK: click "${control.label || 'a control with no name'}"` : '';
}
const decoded = path => { try { return decodeURIComponent(path); } catch { return path; } };
const lookupFailed = e => /^(ENOTFOUND|EAI_AGAIN|ENODATA|ESERVFAIL|ETIMEOUT)$/.test(e.code || '') || /DNS lookup timed out/.test(e.message);
function address(text) {
  const value = text.trim();
  try { return new URL(/^[a-z][a-z\d+.-]*:(?!\d)/i.test(value) ? value : /^[^\s/]+\.[^\s/]+/.test(value) ? `https://${value}` : ''); } catch { return null; }
}
function installDriver(fullName) {
  if (window.__lbu) return;
  const w = window.__lbu = { items: [], at: performance.now() };
  new MutationObserver(() => { w.at = performance.now(); }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  w.label = e => clean(e.getAttribute('aria-label') || e.labels?.[0]?.innerText || (/^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) ? '' : e.innerText) || e.placeholder || e.title || e.alt || e.querySelector?.('img')?.alt || (/^(submit|button)$/.test(e.type) ? e.value : '') || e.name || e.id).slice(0, 90);
  const named = w.label;
  w.text = () => {
    let text = document.body?.innerText || '';
    for (const e of document.querySelectorAll('a[title]')) { const full = fullName(e.innerText || '', clean(e.title)); if (full) text = text.replace(e.innerText, () => full); }
    return text;
  };
  w.label = e => { const short = named(e); return fullName(short, clean(e.title)) || short; };
  const seen = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const all = root => [...root.querySelectorAll('*')].flatMap(e => [e, ...(e.shadowRoot ? all(e.shadowRoot) : [])]);
  const want = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=switch],[role=combobox],[contenteditable=true],[onclick]';
  w.scan = () => {
    w.items = all(document).filter(e => e.matches(want) && seen(e)).slice(0, 400);
    return w.items.map((e, i) => {
      const kind = e.tagName === 'INPUT' ? e.type : e.getAttribute('role') || e.tagName.toLowerCase();
      const value = e.tagName === 'SELECT' ? e.selectedOptions[0]?.text + ' of ' + [...e.options].map(o => o.text).slice(0, 30).join(' / ') : /^(checkbox|radio)$/.test(e.type) ? (e.checked ? 'on' : 'off') : w.meta(e).sensitive ? '' : e.value;
      return `${i} ${kind} ${w.label(e)}${value && typeof value === 'string' ? ' = ' + value.slice(0, 300) : ''}${e.disabled ? ' (disabled)' : ''}`;
    });
  };
  w.meta = e => {
    if (!e) return null;
    // A form field named "elements" or "querySelector" hides the form's own; ask the prototypes.
    const form = e.form || e.closest('form'), find = s => Element.prototype.querySelector.call(form, s);
    const fields = form ? [...Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements').get.call(form)] : [];
    const search = !!(e.type === 'search' || e.getAttribute('role') === 'searchbox' || form && (Element.prototype.getAttribute.call(form, 'role') === 'search' || find('input[type=search],[role=searchbox],[name=q],[name=query],[name=search],[name=s],[name=term],[name=keyword],[name=keywords],[name=lookup]')));
    return { label: w.label(e), clickable: e.matches('a[href],button,input[type=submit],input[type=button],[role=button],[role=link]'), type: e.type || '', sensitive: e.type === 'password' || /(?:^|\s)(?:cc-|(?:current|new)-password|one-time-code)/.test(e.autocomplete || '') || /pass.?word|passwd|\bpwd\b|passcode|card.?number|cardholder|security.?code|cvv|cvc|credit.?card|\botp\b|one.?time.?code|verification.?code/i.test([e.name, e.id, e.placeholder, w.label(e)].join(' ')), contact: !!form && !!find('textarea,input[type=email],input[type=tel],input[type=password]'), filled: fields.some(f => f.tagName === 'TEXTAREA' || f.tagName === 'INPUT' && !/^(hidden|submit|image|button|reset|checkbox|radio|range|color)$/.test(f.type)), search, submit: /^(submit|image)$/.test(e.type), choice: /^(checkbox|radio)$/.test(e.type) || e.tagName === 'SELECT' || /^(switch|checkbox|radio|option|tab)$/.test(e.getAttribute('role')) };
  };
  // A model may add words after the number it means: "114 a next:" -> "114", unless that is a control's own name.
  w.number = t => { const n = t.match(/^\d+/)[0]; return w.items[+n] && !w.items.some(e => w.label(e).toLowerCase() === t.toLowerCase()) ? n : ''; };
  w.only = name => {
    const label = clean(name).toLowerCase(), all = w.scan() && w.items, same = all.flatMap((e, i) => label && w.label(e).toLowerCase() === label ? [i] : []);
    return same.length && same.every(i => i === same[0] || all[i].href && all[i].href === all[same[0]].href) ? String(same[0]) : '';
  };
  // The middle of a control can be covered by, or hold, another control. Only its own area takes a mouse click.
  w.spot = e => {
    const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    let hit = document.elementFromPoint(x, y), inner;
    while ((inner = hit?.shadowRoot?.elementFromPoint(x, y)) && inner !== hit) hit = inner;
    return hit && e.contains(hit) && hit.closest(want) === e ? [x, y] : null;
  };
  w.same = (e, was) => !!e?.isConnected && JSON.stringify(w.meta(e)) === was;
  // Checked and typed in one step, so a page cannot move the cursor to another field in between.
  w.type = (e, was, text) => {
    if (!w.same(e, was)) return 'the control changed; look again';
    e.focus();
    if (e.getRootNode().activeElement !== e || !w.same(e, was)) return 'the control changed; look again';
    e.select ? e.select() : getSelection().selectAllChildren(e);
    return document.execCommand(text ? 'insertText' : 'delete', false, text) || !text ? '' : 'this field does not take typed text';
  };
  w.find = t => {
    if (/^\d+$/.test(t)) return w.items[+t];
    w.scan(); const n = clean(t).toLowerCase();
    return w.items.find(e => w.label(e).toLowerCase() === n) || w.items.find(e => w.label(e).toLowerCase().includes(n));
  };
}
export const helpers = `(${installDriver.toString()})(${fullName.toString()})`;
// The one change made in the page's own scripts: new windows open in this tab.
const oneTab = 'window.open = url => { if (url) location.href = url; return null; };';
const keys = { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38, PageDown: 34 };
export async function createPage(cdp, { ownOrigin, ok = [], env = process.env, lookup, settleMs = 8000 } = {}) {
  const { call } = cdp;
  cdp.setOrigin?.(ownOrigin);
  let sent = false, blocked = 0, loading = false, viewed, current = { label: '', say: '' }, held = '';
  const typed = [];
  const requests = new Set();
  let mainFrame;
  // The checks live in their own script world, which the page's scripts cannot see or change.
  let world;
  const enter = async () => {
    const { executionContextId: contextId } = await call('Page.createIsolatedWorld', { frameId: mainFrame, worldName: 'lbu' });
    await call('Runtime.evaluate', { expression: helpers, contextId });
    return contextId;
  };
  const evaluate = async expression => call('Runtime.evaluate', { expression, contextId: await (world ??= enter()), returnByValue: true, awaitPromise: true });
  const run = async expression => {
    const result = await evaluate(expression).catch(e => {
      world = undefined;
      // The page moved on before this ran: ask the new one.
      if (/Cannot find (?:default )?(?:execution )?context/i.test(e.message)) return evaluate(expression);
      throw e;
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'Page script failed.');
    return result.result?.value;
  };
  cdp.on('Page.frameStartedLoading', () => { loading = true; });
  cdp.on('Page.frameNavigated', event => { if (!event?.frame?.parentId) world = undefined; });
  cdp.on('Page.frameStoppedLoading', () => { loading = false; });
  cdp.on('Page.javascriptDialogOpening', () => call('Page.handleJavaScriptDialog', { accept: false }));
  const intercept = async event => {
    try {
      const url = new URL(event.request.url);
      if (/^https?:$/.test(url.protocol)) {
        if (env.LBU_NO_INTERNET === '1' && url.origin !== ownOrigin) throw new Error('Network access is disabled.');
        await checkedURL(url.href, { ownOrigin, lookup });
      } else if (!/^(about:|data:|blob:)$/.test(url.protocol)) throw new Error('Private protocol refused.');
      // Backstop, however the page started it: after typing, a form post waits for approval, and so does an address that carries the text. Searches may use the address.
      if (event.resourceType === 'Document' && event.request.method && typed.length && !(current.label && ok.includes(current.label))) {
        const carried = [...[...url.searchParams].flat(), ...decoded(url.pathname).split('/'), decoded(url.pathname)].map(v => v.trim().toLowerCase());
        const carries = t => !t.search && carried.some(v => v === t.text || t.text.length > 3 && v.includes(t.text));
        if (event.request.method !== 'GET' || typed.some(carries)) { held = `ASK: ${current.say || 'send the form'}`; throw new Error('Held for approval.'); }
      }
      await call('Fetch.continueRequest', { requestId: event.requestId });
    } catch (e) {
      const missing = lookupFailed(e);
      if (!missing && !held && event.resourceType === 'Document' && event.frameId === mainFrame) blocked++;
      await call('Fetch.failRequest', { requestId: event.requestId, errorReason: missing ? 'NameNotResolved' : 'BlockedByClient' }).catch(() => {});
    }
  };
  cdp.on('Fetch.requestPaused', event => { const pending = intercept(event); requests.add(pending); return pending.finally(() => requests.delete(pending)); });
  const status = async () => { await Promise.allSettled([...requests]); return { sent, blocked }; };
  await call('Page.enable');
  mainFrame = (await call('Page.getFrameTree')).frameTree?.frame.id;
  await call('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
  await call('Browser.setDownloadBehavior', { behavior: 'deny', ...(cdp.contextId ? { browserContextId: cdp.contextId } : {}) });
  await call('Page.addScriptToEvaluateOnNewDocument', { source: helpers, worldName: 'lbu' });
  await call('Page.addScriptToEvaluateOnNewDocument', { source: oneTab });
  await call('Runtime.evaluate', { expression: oneTab });
  await run(helpers);
  const settle = async () => {
    for (const end = Date.now() + settleMs; Date.now() < end; await sleep(80)) {
      if (!loading && await run('document.readyState === "complete" && !!window.__lbu && performance.now() - __lbu.at > 500').catch(() => false)) return;
    }
  };
  const short = async action => /^\d+\s/.test(action.target || '') ? { ...action, target: await run(`__lbu.number(${JSON.stringify(action.target.trim())})`).catch(() => '') || action.target } : { ...action };
  const born = () => run('performance.timeOrigin').catch(() => 0);
  const state = async () => {
    await run(helpers);
    viewed = await born();
    return run('({url: location.href, title: document.title, controls: __lbu.scan(), text: __lbu.text().slice(0, 24000)})');
  };
  async function act({ do: verb, target = '', text = '' }) {
    if (verb === 'open') {
      const url = address(text || target);
      if (!url) return `not an address: "${text || target}"`;
      current = { label: '', say: `open ${url.hostname}` };
      try { if (env.LBU_NO_INTERNET === '1' && url.origin !== ownOrigin) throw new Error('Network access is disabled.'); await checkedURL(url.href, { ownOrigin, lookup }); }
      catch (e) { if (lookupFailed(e)) return `did not load: ${url.hostname} (${e.code || e.message})`; blocked++; return `refused: ${e.message}`; }
      const result = await call('Page.navigate', { url: url.href }); return result.errorText ? `did not load: ${url.hostname} (${result.errorText})` : '';
    }
    if (verb === 'wait') {
      const read = () => run('document.body?.innerText || ""').catch(() => ''), was = await read();
      let last = was, since = Date.now();
      for (const end = Date.now() + (text ? 10000 : 2500); Date.now() < end; await sleep(150)) {
        const now = await read();
        if (text && now.toLowerCase().includes(text.toLowerCase())) return '';
        if (now !== last) { last = now; since = Date.now(); }
        if (now && now !== was && Date.now() - since > (text ? 1500 : 0)) return '';
      }
      return `waited; ${text ? 'the text did not appear' : 'nothing changed'}`;
    }
    if (verb === 'back') return run('history.back()').then(() => '');
    if (verb === 'scroll') return run('scrollTo(0, document.body.scrollHeight)').then(() => '');
    if (verb === 'key') {
      if (!keys[text]) return 'unknown key';
      if (text === 'Enter') {
        const control = await run('__lbu.meta(document.activeElement)');
        const refusal = guard(control || { label: '' }, 'key', ok); if (refusal) return refusal;
        current = { label: control?.label, say: `press Enter in "${control?.label || 'a field with no name'}"` };
        if ((control?.contact || control?.filled) && !control.search || control?.clickable && risky.test(control.label)) sent = true;
      }
      for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: text, code: text, windowsVirtualKeyCode: keys[text], ...(text === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) });
      return '';
    }
    if (!['click', 'type', 'select'].includes(verb)) return 'unknown action';
    const t = JSON.stringify(String(target));
    const control = await run(`__lbu.meta(__lbu.held = __lbu.find(${t}))`), was = JSON.stringify(JSON.stringify(control));
    if (!control) return `no control "${target}"`;
    const refusal = guard(control, verb, ok, verb === 'select' ? text : ''); if (refusal) return refusal;
    current = { label: control.label, say: `${verb} "${control.label || 'a control with no name'}"` };
    if (verb === 'click' && !control.choice && !control.search && (risky.test(control.label) || (control.contact || control.filled) && control.submit)) sent = true;
    if (verb === 'select') return run(`(e => { if (!__lbu.same(e, ${was})) return 'the control changed; look again'; const n = ${JSON.stringify(text)}.trim().toLowerCase(); const o = [...(e.options || [])].find(o => o.text.trim().toLowerCase() === n || o.value.toLowerCase() === n); if (!o) return 'no such option'; e.value = o.value; for (const type of ['input', 'change']) e.dispatchEvent(new Event(type, {bubbles:true})); return ''; })(__lbu.held)`);
    if (verb === 'type') {
      if (text.trim()) typed.push({ text: text.trim().toLowerCase(), search: control.search || /\b(search|find|filter|query|keywords?|look[\s-]?up)\b/i.test(control.label) });
      return await run(`__lbu.type(__lbu.held, ${was}, ${JSON.stringify(text)})`) || '';
    }
    // The page can react to the pointer arriving, so the control is checked again before the press.
    const check = first => run(`(e => { if (!__lbu.same(e, ${was})) return 'changed'; ${first ? "e.removeAttribute('target'); e.form?.removeAttribute('target'); e.scrollIntoView({block:'center',behavior:'instant'});" : ''} return __lbu.spot(e); })(__lbu.held)`);
    const mouse = (type, [x, y]) => call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
    let spot = await check(true);
    if (Array.isArray(spot)) { await mouse('mouseMoved', spot); spot = await check(false); }
    if (spot === 'changed') return 'the control changed; look again';
    if (Array.isArray(spot)) for (const type of ['mousePressed', 'mouseReleased']) await mouse(type, spot);
    else await run('__lbu.held.click()');
    return '';
  }
  return {
    state, status, text: async () => { await run(helpers); return run('__lbu.text()'); }, close: () => cdp.close(),
    async labels(actions) {
      const result = [];
      for (const action of actions) {
        const copy = await short(action);
        if (/^\d+$/.test(copy.target)) copy.target = await run(`__lbu.label(__lbu.find(${JSON.stringify(copy.target)}))`).catch(() => '') || copy.target;
        result.push(copy);
      }
      return result;
    },
    async batch(actions) {
      let ran = 0, note = ''; viewed ??= await born(); held = '';
      actions = await Promise.all(actions.map(short));
      const names = await Promise.all(actions.map(a => /^\d+$/.test(a.target) ? run(`__lbu.label(__lbu.items[${a.target}])`).catch(() => '') : ''));
      for (const [i, action] of actions.entries()) {
        if (/^(click|type|select)$/.test(action.do) && viewed !== await born()) {
          // Another page than the one the model saw: go on only when one control has that exact name.
          await run(helpers);
          const name = /^\d+$/.test(action.target) ? names[i] : action.target;
          const now = name && await run(`__lbu.only(${JSON.stringify(name)})`).catch(() => '');
          if (!now) { note = 'the page changed; numbers are new'; break; }
          action.target = now;
        }
        note = await act(action).catch(e => e.message.slice(0, 200));
        if (note) break;
        ran++;
        // A form can take a moment to start leaving the page.
        if (settleMs && /^(click|select|key)$/.test(action.do)) await sleep(150);
        await settle();
        await status();
        if (held) { note = held; break; }
      }
      if (!held && (!note || /^did not load/.test(note)) && await run('location.protocol').catch(() => '') === 'chrome-error:') {
        const { entries, currentIndex } = await call('Page.getNavigationHistory');
        const host = entries[currentIndex]?.url ? new URL(entries[currentIndex].url).hostname : 'page';
        note = `did not load: ${host} (${(await run('document.body.innerText')).match(/ERR_[A-Z_]+/)?.[0] || 'error'})`;
        if (currentIndex > 1) { await call('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id }); await settle(); note += '; back on the page before'; }
      }
      const load = await status(); if (held) note = held;
      const view = await state().catch(async () => { await settle(); return state(); }).catch(e => ({ error: e.message, text: '', url: '' }));
      return { ran, note, ...load, ...view };
    }
  };
}
