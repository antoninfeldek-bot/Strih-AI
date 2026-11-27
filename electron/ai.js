// Střih AI – jazykový model: offline (llama.cpp server s modelem v počítači) nebo Claude (internet, vlastní API klíč).
const { app, net, safeStorage } = require('electron');
const path = require('path'), fs = require('fs'), os = require('os');
const { spawn } = require('child_process');

const LLMS = [
  { id: 'qwen7', file: 'Qwen2.5-7B-Instruct-Q4_K_M.gguf', url: 'https://huggingface.co/bartowski/Qwen2.5-7B-Instruct-GGUF/resolve/main/Qwen2.5-7B-Instruct-Q4_K_M.gguf', size: 4683, ctx: 16384, name: 'Doporučený (Qwen 2.5 7B)' },
  { id: 'gemma9', file: 'gemma-2-9b-it-Q4_K_M.gguf', url: 'https://huggingface.co/bartowski/gemma-2-9b-it-GGUF/resolve/main/gemma-2-9b-it-Q4_K_M.gguf', size: 5761, ctx: 8192, name: 'Nejlepší čeština (Gemma 2 9B) – silnější počítač' },
  { id: 'tiny', file: 'qwen2.5-0.5b-instruct-q4_k_m.gguf', url: 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf', size: 491, ctx: 8192, name: 'Test (malý)', hidden: true },
];
const CLAUDE_MODEL = 'claude-sonnet-5-5';

module.exports = function setupAI({ ipcMain, send, BIN, exe, download }) {
  const dir = () => path.join(app.getPath('userData'), 'llm');
  const have = m => fs.existsSync(path.join(dir(), m.file));
  const serverBin = () => [path.join(BIN, exe('llama-server')), path.join(__dirname, '..', 'bin', exe('llama-server'))].find(f => fs.existsSync(f));
  let srv = null;   // {p, port, model, ready}
  let job = null;

  ipcMain.handle('st:llms', () => ({ server: !!serverBin(), list: LLMS.filter(m => !m.hidden || have(m)).map(m => ({ id: m.id, name: m.name, size: m.size, have: have(m) })) }));
  ipcMain.handle('st:llmGet', async (e, id) => {
    const m = LLMS.find(x => x.id === id); if (!m) return { ok: false, error: 'neznámý model' };
    if (have(m)) return { ok: true };
    fs.mkdirSync(dir(), { recursive: true });
    return download({ url: m.url, dest: path.join(dir(), m.file), sizeMB: m.size, id, channel: 'st:llmProgress' });
  });

  /* ---------- offline server ---------- */
  const freePort = () => new Promise(res => { const s = require('net').createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  async function ensureServer(m) {
    if (srv && srv.model === m.id && srv.p && !srv.p.killed) { if (srv.ready) return srv; await srv.wait; return srv; }
    stopServer();
    const bin = serverBin(); if (!bin) throw new Error('V aplikaci chybí llama-server');
    const port = await freePort(), threads = String(Math.max(2, Math.min(8, os.cpus().length - 1)));
    const args = ['-m', path.join(dir(), m.file), '--host', '127.0.0.1', '--port', String(port), '-c', String(m.ctx), '-np', '1', '-t', threads, '--no-webui', '-ngl', process.platform === 'darwin' && process.arch === 'arm64' ? '99' : '0'];
    const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; p.stderr.on('data', d => { err = (err + d).slice(-3000); });
    srv = { p, port, model: m.id, ready: false };
    srv.wait = (async () => {
      const t0 = Date.now();
      for (;;) {
        if (p.exitCode != null) throw new Error('AI model se nespustil: ' + (err.trim().split('\n').pop() || p.exitCode));
        try { const r = await net.fetch(`http://127.0.0.1:${port}/health`); if (r.ok) break; } catch (e) {}
        if (Date.now() - t0 > 240000) throw new Error('AI model se nenačetl včas');
        send('st:llmStatus', { phase: 'load', s: Math.round((Date.now() - t0) / 1000) });
        await new Promise(r => setTimeout(r, 700));
      }
      srv.ready = true;
    })();
    p.on('close', () => { if (srv && srv.p === p) srv = null; });
    await srv.wait; return srv;
  }
  function stopServer() { if (srv && srv.p) { try { srv.p.kill(); } catch (e) {} } srv = null; }
  app.on('before-quit', stopServer);

  async function localChat(m, system, user, maxTokens) {
    const s = await ensureServer(m);
    const ac = new AbortController(); job = { ac };
    const r = await net.fetch(`http://127.0.0.1:${s.port}/v1/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ac.signal,
      body: JSON.stringify({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.2, max_tokens: maxTokens || 3000, stream: true, response_format: { type: 'json_object' } }),
    });
    if (!r.ok || !r.body) throw new Error('AI model odpověděl chybou ' + r.status + ': ' + (await r.text().catch(() => '')).slice(0, 200));
    const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '', out = '', n = 0;
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      buf += dec.decode(value, { stream: true }); let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!l.startsWith('data:')) continue; const d = l.slice(5).trim(); if (d === '[DONE]') continue;
        try { const j = JSON.parse(d); const c = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content; if (c) { out += c; n++; if (n % 8 === 0) send('st:llmStatus', { phase: 'gen', tokens: n }); } } catch (e) {}
      }
    }
    return out;
  }
  async function claudeChat(key, system, user, maxTokens) {
    const ac = new AbortController(); job = { ac };
    send('st:llmStatus', { phase: 'cloud' });
    const r = await net.fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ac.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: maxTokens || 4000, system, messages: [{ role: 'user', content: user }] }),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error((j && j.error && j.error.message) || ('Claude odpověděl chybou ' + r.status));
    return (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  }
  ipcMain.handle('st:llm', async (e, { backend, model, key, system, user, maxTokens }) => {
    try {
      let text;
      if (backend === 'claude') { if (!key) throw new Error('Chybí API klíč pro Claude'); text = await claudeChat(key, system, user, maxTokens); }
      else { const m = LLMS.find(x => x.id === model) || LLMS[0]; if (!have(m)) throw new Error('Nejdřív stáhni offline AI model'); text = await localChat(m, system, user, maxTokens); }
      return { ok: true, text };
    } catch (er) { return { ok: false, error: job && job.ac.signal.aborted ? 'zrušeno' : er.message }; }
    finally { job = null; }
  });
  ipcMain.handle('st:llmCancel', () => { if (job) job.ac.abort(); });
  ipcMain.handle('st:llmStop', () => stopServer());

  /* ---------- API klíč: jen když ho uživatel chce pamatovat, šifrovaně (Klíčenka / DPAPI) ---------- */
  const keyFile = () => path.join(app.getPath('userData'), 'claude.key');
  ipcMain.handle('st:keyGet', () => { try { const b = fs.readFileSync(keyFile()); return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(b) : ''; } catch (e) { return ''; } });
  ipcMain.handle('st:keySet', (e, k) => {
    try { if (!k) { fs.rmSync(keyFile(), { force: true }); return true; } if (!safeStorage.isEncryptionAvailable()) return false; fs.writeFileSync(keyFile(), safeStorage.encryptString(k)); return true; } catch (er) { return false; }
  });
};
module.exports.LLMS = LLMS;
