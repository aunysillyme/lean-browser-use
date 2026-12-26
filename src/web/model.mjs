import fs from 'node:fs';
import path from 'node:path';
import { cacheDir, write } from './cache.mjs';

const keys = { openai: 'OPENAI_API_KEY', gemini: 'GEMINI_API_KEY', jev: 'TYPESAFE_API_KEY' };
export const noKey = 'set OPENAI_API_KEY or GEMINI_API_KEY, or use the runner agent route.';
export function catalog(env = process.env) {
  let data;
  try { data = JSON.parse(fs.readFileSync(env.LBU_MODELS || new URL('./models.json', import.meta.url), 'utf8')); }
  catch { throw Object.assign(new Error('Use a readable JSON models file.'), { exitCode: 2 }); }
  if (!Array.isArray(data.models) || data.models.some(m => !m.id || !keys[m.provider] || !Array.isArray(m.fits) || !Array.isArray(m.usd_per_mtok) || m.usd_per_mtok.length !== 2 || m.usd_per_mtok.some(n => !Number.isFinite(n) || n < 0))) throw Object.assign(new Error('Use a models file with id, provider, fits and two prices.'), { exitCode: 2 });
  return data.models;
}
export function available(env = process.env) { return catalog(env).filter(m => env[keys[m.provider]]); }
export function readers(env = process.env, id) {
  const all = available(env).filter(m => m.fits.includes('reader'));
  if (!id) return all;
  const picked = all.find(m => m.id === id);
  if (!picked) throw Object.assign(new Error('Choose an available reader model.'), { exitCode: 2 });
  return [picked, ...all.filter(m => m !== picked)];
}
export function redact(text, env = process.env) {
  let safe = String(text);
  for (const key of Object.values(keys).map(k => env[k]).filter(Boolean).sort((a, b) => b.length - a.length)) safe = safe.split(key).join('hidden');
  return safe;
}
export function record(row, env = process.env) {
  const entry = { at: new Date().toISOString(), command: row.command, model: row.model, input: row.input || 0, output: row.output || 0, usd: row.usd || 0, seconds: row.seconds || 0 };
  try { write(path.join(cacheDir(env), 'helper-usage.jsonl'), JSON.stringify(entry) + '\n', true); }
  catch { console.error('Warning: helper usage could not be saved.'); }
}
export function meter(command, env = process.env) {
  const rows = [];
  return { rows, get usd() { return rows.reduce((n, r) => n + r.usd, 0); }, onUsage(row) { const entry = { ...row, command }; rows.push(entry); record(entry, env); } };
}
export async function askJSON({ model, prompt, brief, schema, effort = 'low', timeoutMs = 30000, fetchImpl = fetch, env = process.env, command = 'ask', onUsage }) {
  const item = typeof model === 'string' ? catalog(env).find(m => m.id === model) : model;
  if (!item || !env[keys[item.provider]]) throw Object.assign(new Error(noKey), { exitCode: 4 });
  if (env.LBU_NO_INTERNET === '1') throw new Error('Network access is disabled by LBU_NO_INTERNET.');
  const key = env[keys[item.provider]], started = Date.now();
  const headers = { 'Content-Type': 'application/json' };
  let url, body;
  if (item.provider === 'openai') {
    url = 'https://api.openai.com/v1/responses'; headers.Authorization = `Bearer ${key}`;
    body = { model: item.id, input: prompt, instructions: brief, store: false, text: { format: { type: 'json_schema', name: 'reply', strict: true, schema } }, reasoning: { effort } };
  } else if (item.provider === 'gemini') {
    url = 'https://generativelanguage.googleapis.com/v1beta/interactions'; headers['x-goog-api-key'] = key; headers['Api-Revision'] = '2026-05-20';
    body = { model: item.id, input: prompt, system_instruction: brief, store: false, response_format: { type: 'text', mime_type: 'application/json', schema }, generation_config: { thinking_level: effort } };
  } else {
    url = 'https://api.typesafe.ai/v1/systemone'; headers.Authorization = `Bearer ${key}`;
    body = { state: prompt, model: item.id, questions: schema };
  }
  // Most replies take a second or two; one that stalls is asked again early, twice, before the full wait.
  const patience = Math.min(timeoutMs, 5000 + Math.ceil(String(prompt ?? '').length / 20));
  for (let attempt = 0; attempt < 3; attempt++) {
    let response, data, counted = false, received = false;
    const account = () => {
      if (counted) return;
      counted = true;
      const usage = data?.usage || {};
      const input = Number(usage.input_tokens ?? usage.total_input_tokens ?? 0) || 0;
      const output = (Number(usage.output_tokens ?? usage.total_output_tokens ?? 0) || 0) + (Number(usage.total_thought_tokens) || 0);
      const row = { command, model: item.id, input, output, usd: (input * item.usd_per_mtok[0] + output * item.usd_per_mtok[1]) / 1e6, seconds: (Date.now() - started) / 1000 };
      if (onUsage) onUsage(row); else record(row, env);
    };
    try {
      response = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(attempt < 2 ? Math.min(timeoutMs, patience * (attempt + 1)) : timeoutMs) });
      if (response.status === 401 || response.status === 403) { account(); throw new Error(`Model HTTP ${response.status}`); }
      const raw = await response.text(); received = true;
      try { data = JSON.parse(raw); } catch { data = null; }
      account();
      if (!response.ok) {
        if (attempt === 0 && (response.status === 429 || response.status >= 500)) continue;
        throw new Error(`Model HTTP ${response.status}: ${redact(raw, env).slice(0, 1000)}`);
      }
      let text;
      if (item.provider === 'openai') text = data?.output?.filter(o => o.type === 'message').at(-1)?.content?.filter(c => c.type === 'output_text').map(c => c.text).join('');
      else if (item.provider === 'gemini') text = data?.steps?.filter(s => s.type === 'model_output').flatMap(s => s.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
      else return { value: data, input: Number(data?.usage?.input_tokens ?? data?.usage?.total_input_tokens ?? 0), output: Number(data?.usage?.output_tokens ?? data?.usage?.total_output_tokens ?? 0) };
      let value;
      try { value = JSON.parse(text); } catch { throw new Error('Model reply is not valid JSON.'); }
      return { value, input: Number(data?.usage?.input_tokens ?? data?.usage?.total_input_tokens ?? 0), output: Number(data?.usage?.output_tokens ?? data?.usage?.total_output_tokens ?? 0) + Number(data?.usage?.total_thought_tokens || 0) };
    } catch (e) {
      account();
      if (attempt < 2 && e.name === 'TimeoutError') continue;
      if (attempt === 0 && (!response || !received && response.status !== 401 && response.status !== 403)) continue;
      throw new Error(redact(e.message, env));
    }
  }
}
export function session(command, options = {}) {
  const env = options.env || process.env, usage = meter(command, env), impl = options.askJSON || askJSON;
  return { usage, async call(args) {
    let counted = false;
    const started = Date.now(), model = typeof args.model === 'string' ? catalog(env).find(m => m.id === args.model) : args.model;
    const account = row => { counted = true; usage.onUsage(row); };
    try {
      const result = await impl({ ...options, ...args, env, command, onUsage: account });
      if (!counted) account({ model: model.id, input: result.input || 0, output: result.output || 0, usd: ((result.input || 0) * model.usd_per_mtok[0] + (result.output || 0) * model.usd_per_mtok[1]) / 1e6, seconds: (Date.now() - started) / 1000 });
      return result;
    } catch (e) {
      if (!counted) account({ model: model?.id || '', input: 0, output: 0, usd: 0, seconds: (Date.now() - started) / 1000 });
      throw new Error(redact(e.message, env));
    }
  } };
}
