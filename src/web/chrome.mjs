import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { proxy } from './proxy.mjs';

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export function find(env = process.env) {
  const home = os.homedir();
  const candidates = [env.LBU_CHROME];
  const apps = ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser'];
  if (process.platform === 'darwin') for (const app of apps) for (const base of ['/Applications', path.join(home, 'Applications')]) candidates.push(`${base}/${app}.app/Contents/MacOS/${app}`);
  if (process.platform === 'win32') for (const base of [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean)) for (const app of ['Google/Chrome/Application/chrome.exe', 'Chromium/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe', 'BraveSoftware/Brave-Browser/Application/brave.exe']) candidates.push(path.join(base, app));
  if (process.platform === 'linux') candidates.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/usr/bin/brave-browser', '/opt/google/chrome/chrome');
  for (const dir of (env.PATH || '').split(path.delimiter)) for (const name of ['google-chrome', 'chromium', 'chromium-browser', 'msedge', 'brave-browser', 'chrome', 'brave']) candidates.push(path.join(dir, name + (process.platform === 'win32' ? '.exe' : '')));
  return candidates.find(file => { if (!file) return false; try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; } }) || null;
}
export async function connect(url, WebSocketImpl = WebSocket) {
  const socket = new WebSocketImpl(url), pending = new Map(), listeners = new Map(); let count = 0;
  await new Promise((resolve, reject) => { const timer = setTimeout(() => { socket.close(); reject(new Error('Chrome connection timed out.')); }, 5000); socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true }); socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Chrome connection failed.')); }, { once: true }); });
  socket.addEventListener('message', event => {
    let message; try { message = JSON.parse(event.data); } catch { return; }
    const pair = pending.get(message.id);
    if (pair) { pending.delete(message.id); clearTimeout(pair.timer); message.error ? pair.reject(new Error(message.error.message)) : pair.resolve(message.result); }
    for (const listener of listeners.get(message.method) || []) Promise.resolve().then(() => listener(message.params)).catch(() => {});
  });
  socket.addEventListener('close', () => { for (const pair of pending.values()) { clearTimeout(pair.timer); pair.reject(new Error('Chrome connection closed.')); } pending.clear(); });
  return {
    call(method, params = {}) { return new Promise((resolve, reject) => { const id = ++count, timer = setTimeout(() => { pending.delete(id); reject(new Error(`Chrome timeout: ${method}`)); }, 15000); pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params })); }); },
    on(method, listener) { if (!listeners.has(method)) listeners.set(method, []); listeners.get(method).push(listener); },
    close() { socket.close(); }
  };
}
export async function launch({ show = false, env = process.env, executable = find(env), spawnImpl = spawn } = {}) {
  if (!executable) throw new Error('Install Chrome, Chromium, Edge or Brave, or set LBU_CHROME.');
  const folder = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lbu-chrome-'));
  const args = [`--user-data-dir=${folder}`, '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', '--block-new-web-contents', '--no-first-run', '--no-default-browser-check', '--window-size=1280,900', '--disable-gpu', '--deny-permission-prompts', '--disable-background-networking', '--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'];
  if (!show) args.push('--headless=new');
  if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox');
  args.push('about:blank');
  let child, closing, exited = false, spawnError, port;
  const tabs = new Set(), proxies = new Set(), signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const close = () => closing ||= (async () => {
    await Promise.all([...tabs].map(tab => tab.close()));
    await Promise.all([...proxies].map(p => p.close())); proxies.clear();
    if (child && !exited) {
      const kill = signal => { try { if (process.platform !== 'win32') process.kill(-child.pid, signal); else child.kill(signal); } catch {} };
      if (process.platform === 'win32') {
        const tree = spawn(`${process.env.SystemRoot || 'C:\\Windows'}\\System32\\taskkill.exe`, ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        tree.on('error', () => child.kill());
        await Promise.race([once(tree, 'exit').catch(() => {}), sleep(1500)]);
      } else kill('SIGTERM');
      await Promise.race([once(child, 'exit').catch(() => {}), sleep(1500)]);
      kill('SIGKILL');
      if (!exited) await Promise.race([once(child, 'exit').catch(() => {}), sleep(1500)]);
      await sleep(150);
    }
    try { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    catch { console.error(`Warning: remove the temporary browser folder ${folder}`); }
    for (const signal of signals) process.removeListener(signal, handlers[signal]);
  })();
  const handlers = Object.fromEntries(signals.map(signal => [signal, () => { close().finally(() => process.exit(128 + ({ SIGINT: 2, SIGTERM: 15, SIGHUP: 1 })[signal])); }]));
  for (const signal of signals) process.once(signal, handlers[signal]);
  try {
    child = spawnImpl(executable, args, { stdio: 'ignore', windowsHide: !show, detached: process.platform !== 'win32', env: { ...process.env, TMPDIR: folder } });
    child.once('exit', () => { exited = true; }); child.once('error', e => { spawnError = e; exited = true; });
    for (let i = 0; i < 150; i++) {
      if (spawnError) throw spawnError;
      if (exited) throw new Error('Chrome stopped before opening its debugging port.');
      try { port = +fs.readFileSync(path.join(folder, 'DevToolsActivePort'), 'utf8').split('\n')[0]; if (port) break; } catch {}
      await sleep(100);
    }
    if (!port) throw new Error('Chrome debugging port did not open.');
    const base = `http://127.0.0.1:${port}`;
    const control = async (route, body) => {
      const response = await fetch(base + route, { method: body ? 'PUT' : 'GET', signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error(`Chrome HTTP ${response.status}`);
      return response.json();
    };
    return { folder, pid: child.pid, close, async tab() {
      const version = await control('/json/version');
      const browser = await connect(version.webSocketDebuggerUrl);
      let context, gate;
      try {
        gate = await proxy(env); proxies.add(gate);
        context = (await browser.call('Target.createBrowserContext', { disposeOnDetach: true, proxyServer: gate.address, proxyBypassList: '<-loopback>' })).browserContextId;
        const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank', browserContextId: context });
        const list = await control('/json/list');
        const target = list.find(t => t.id === targetId);
        if (!target) throw new Error('Chrome tab did not open.');
        const cdp = await connect(target.webSocketDebuggerUrl); tabs.add(cdp);
        const end = cdp.close.bind(cdp);
        cdp.contextId = context;
        cdp.setOrigin = origin => gate.setOrigin(origin);
        cdp.close = () => { tabs.delete(cdp); end(); browser.close(); if (proxies.delete(gate)) return gate.close(); };
        return cdp;
      } catch (e) { browser.close(); if (gate && proxies.delete(gate)) await gate.close(); throw e; }
    } };
  } catch (e) { await close(); throw e; }
}
export async function render(url, options = {}) {
  const browser = options.browser ? await options.browser : await launch(options);
  let page;
  try {
    const { createPage } = await import('./page.mjs');
    page = await createPage(await browser.tab(), { env: options.env });
    const result = await page.batch([{ do: 'open', target: '', text: url }]);
    if (result.note || result.error) throw new Error(result.note || result.error);
    return await page.text();
  } finally { await page?.close(); if (!options.browser) await browser.close(); }
}
