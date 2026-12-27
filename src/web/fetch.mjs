import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { cacheDir, write } from './cache.mjs';

export function publicAddress(address) {
  const ip = address.replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIP(ip) === 4) {
    const [a, b, c] = ip.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) || (a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) || (a === 203 && b === 0 && c === 113) || ip === [168, 63, 129, 16].join('.'));
  }
  if (net.isIP(ip) !== 6) return false;
  // Only native global unicast. Transition mechanisms can conceal private IPv4.
  const canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  return /^[23]/.test(canonical) && !/^2002:|^2001:(?:0:|:|db8:|10:|20:)/.test(canonical);
}
export async function checkedURL(input, { lookup = dns.lookup, ownOrigin } = {}) {
  const url = new URL(input);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('Use a public HTTP or HTTPS URL.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let timer;
  const addresses = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await Promise.race([lookup(host, { all: true, verbatim: true }), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('DNS lookup timed out.')), 5000); })]).finally(() => clearTimeout(timer));
  if (!addresses.length || (url.origin !== ownOrigin && addresses.some(a => !publicAddress(a.address)))) throw new Error('Private or reserved address refused.');
  return { url, addresses };
}
function request(url, addresses, timeout, requestImpl) {
  return new Promise((resolve, reject) => {
    const transport = requestImpl || (url.protocol === 'https:' ? https.request : http.request);
    const chosen = addresses[0];
    const req = transport(url, {
      method: 'GET', headers: { 'User-Agent': 'lean-browser-use', Accept: 'text/html, text/plain, application/json' },
      lookup: (_host, options, cb) => options?.all ? cb(null, [chosen]) : cb(null, chosen.address, chosen.family)
    }, res => {
      const status = res.statusCode;
      if ([301, 302, 303, 307, 308].includes(status)) { res.resume(); resolve({ status, location: res.headers.location }); return; }
      if (status < 200 || status >= 300) { res.resume(); reject(new Error(`Page HTTP ${status}`)); return; }
      const chunks = []; let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 5_000_000) { req.destroy(new Error('Page exceeds 5 MB.')); return; }
        chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => resolve({ status, type: res.headers['content-type'] || '', body: Buffer.concat(chunks).toString('utf8') }));
    });
    const timer = setTimeout(() => req.destroy(new Error('Page exceeded 15 seconds.')), timeout);
    req.on('error', reject); req.on('close', () => clearTimeout(timer)); req.end();
  });
}
const names = JSON.parse(fs.readFileSync(new URL('./entities.json', import.meta.url), 'utf8'));
export function entities(text) {
  return text.replace(/&(#x[\da-f]+;?|#\d+;?|[a-z][a-z\d]*;?)/gi, (all, name) => {
    if (!name.startsWith('#')) return names[name] ?? all;
    const token = name.replace(/;$/, '');
    const code = token[1].toLowerCase() === 'x' ? parseInt(token.slice(2), 16) : Number(token.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '�';
  });
}
export function fullName(shown, title) {
  const short = shown.replace(/\s+/g, ' ').trim(), stem = short.replace(/\s*(\.\.\.|…)$/, '');
  return stem !== short && stem && title.startsWith(stem) ? title.slice(0, 200) : '';
}
export function htmlText(html, { links = false, url } = {}) {
  const dropped = new Set(['script', 'style', 'noscript', 'svg', 'template']);
  const blocks = /^(address|article|aside|blockquote|br|div|dl|dt|dd|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tr|td|th|ul)$/;
  const pieces = [], skipping = [], addresses = [], attribute = (token, key) => { const m = token.match(new RegExp(`\\s${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')); return m?.[1] || m?.[2] || m?.[3] || ''; };
  let link;
  for (const [token] of html.matchAll(/<!--[\s\S]*?(?:-->|$)|<\/?[a-z][a-z\d:-]*(?:[^"'<>]|"[^"]*"|'[^']*')*>|<![^>]*(?:>|$)|[^<]+|</gi)) {
    const tag = token.match(/^<(\/?)([a-z][a-z\d:-]*)/i), name = tag?.[2].toLowerCase(), closing = !!tag?.[1];
    if (skipping.length) {
      const top = skipping.at(-1);
      if (closing && name === top) skipping.pop();
      else if (!closing && dropped.has(name) && !['script', 'style', 'noscript'].includes(top) && !/\/>$/.test(token)) skipping.push(name);
      continue;
    }
    if (dropped.has(name)) { if (!closing && !/\/>$/.test(token)) skipping.push(name); continue; }
    if (!tag) { if (!token.startsWith('<!')) pieces.push(token); continue; }
    // A link that shows a shortened name often keeps the whole one in its title.
    if (name === 'a' && !closing) link = { at: pieces.length, title: entities(attribute(token, 'title')) };
    if (name === 'a' && closing && link) {
      const whole = fullName(entities(pieces.slice(link.at).join('')), link.title);
      if (whole) pieces.splice(link.at, Infinity, whole.replace(/[&<]/g, c => c === '&' ? '&amp;' : '&lt;'));
      link = undefined;
    }
    if (name === 'a' && links) {
      if (closing) { const address = addresses.pop(); if (address) pieces.push(` (${address})`); }
      else {
        try { addresses.push(new URL(entities(attribute(token, 'href')), url).href); } catch { addresses.push(''); }
      }
    }
    if (blocks.test(name)) pieces.push('\n');
  }
  return entities(pieces.join('')).replace(/[\t \r]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
export function savePage(text, env = process.env) {
  const file = path.join(cacheDir(env), 'pages', `${randomUUID()}.txt`); write(file, text); return file;
}
export async function fetchPage(input, options = {}) {
  const started = Date.now(), env = options.env || process.env;
  let url = input;
  try {
    if (env.LBU_NO_INTERNET === '1') throw new Error('Network access is disabled by LBU_NO_INTERNET.');
    for (let redirects = 0; redirects <= 5; redirects++) {
      const remaining = 15000 - (Date.now() - started);
      if (remaining <= 0) throw new Error('Page exceeded 15 seconds.');
      let timer;
      const result = await Promise.race([
        (async () => { const checked = await checkedURL(url, options); const left = 15000 - (Date.now() - started); if (left <= 0) throw new Error('Page exceeded 15 seconds.'); return request(checked.url, checked.addresses, left, options.requestImpl); })(),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Page exceeded 15 seconds.')), remaining); })
      ]).finally(() => clearTimeout(timer));
      if (result.location) { if (redirects === 5) throw new Error('Page exceeded 5 redirects.'); url = new URL(result.location, url).href; continue; }
      if (result.status >= 300) throw new Error('Redirect has no location.');
      if (!/^(text\/|application\/(?:[\w.+-]*\+)?json)/i.test(result.type)) throw new Error('Use a text, HTML or JSON page.');
      const text = /(?:html|xhtml)/i.test(result.type) ? htmlText(result.body, { ...options, url }) : result.body;
      return { url, text, file: savePage(text, env), error: null, fast: true };
    }
  } catch (e) { return { url: input, text: '', file: null, error: e.message, fast: true }; }
}
