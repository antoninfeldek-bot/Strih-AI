// Střih AI – hlavní proces: okno, soubory, offline přepis (whisper.cpp), průběh zvuku, export přes FFmpeg.
const { app, BrowserWindow, ipcMain, dialog, shell, net } = require('electron');
const path = require('path'), fs = require('fs'), os = require('os');
const { spawn } = require('child_process');

const isWin = process.platform === 'win32';
const RES = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
const BIN = path.join(RES, 'bin');
const MODELS_BUNDLED = path.join(RES, 'models');
const MODELS_USER = () => path.join(app.getPath('userData'), 'models');
const exe = n => n + (isWin ? '.exe' : '');

function ffmpegPath() {
  try { const p = require('ffmpeg-static'); if (p) return p.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep); } catch (e) {}
  return 'ffmpeg';
}
const FF = ffmpegPath();
const whisperBin = () => [path.join(BIN, exe('whisper-cli')), path.join(__dirname, '..', 'bin', exe('whisper-cli'))].find(f => fs.existsSync(f));

// modely Whisperu: v aplikaci je „base“, přesnější se dají jednou stáhnout (pak fungují offline)
const MODELS = [
  { id: 'base', file: 'ggml-base.bin', size: 148, name: 'Rychlý (base)' },
  { id: 'small', file: 'ggml-small-q5_1.bin', size: 190, name: 'Přesnější (small)' },
  { id: 'medium', file: 'ggml-medium-q5_0.bin', size: 539, name: 'Velmi přesný (medium)' },
  { id: 'turbo', file: 'ggml-large-v3-turbo-q5_0.bin', size: 574, name: 'Nejpřesnější (large-v3-turbo)' },
];
const modelPath = m => [path.join(MODELS_USER(), m.file), path.join(MODELS_BUNDLED, m.file)].find(f => fs.existsSync(f));

let win = null;
const send = (ch, d) => { if (win && !win.isDestroyed()) win.webContents.send(ch, d); };

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1000, minHeight: 640, backgroundColor: '#0d0f13', title: 'Střih AI',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false, backgroundThrottling: false },
  });
  win.loadFile(path.join(__dirname, '..', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.on('close', e => {
    // neuložené změny – zeptat se stránky
    if (win.__ok) return; e.preventDefault();
    win.webContents.executeJavaScript('window.__dirty ? 1 : 0').then(d => {
      if (!d) { win.__ok = true; win.close(); return; }
      const r = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Zavřít bez uložení', 'Zrušit'], defaultId: 1, message: 'Projekt má neuložené změny. Zavřít?' });
      if (r === 0) { win.__ok = true; win.close(); }
    }).catch(() => { win.__ok = true; win.close(); });
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());

/* ---------- pomocné ---------- */
function run(cmd, args, { onErr, onOut, signal } = {}) {
  return new Promise((res, rej) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    if (signal) signal.p = p;
    let err = '', out = '';
    p.stdout.on('data', d => { out += d; if (onOut) onOut(String(d)); });
    p.stderr.on('data', d => { err = (err + d).slice(-20000); if (onErr) onErr(String(d)); });
    p.on('error', rej);
    p.on('close', code => code === 0 ? res({ out, err }) : rej(new Error((err.trim().split('\n').slice(-3).join(' ') || 'chyba ' + code).slice(0, 400))));
  });
}
// délka, rozměry a fps z výpisu FFmpegu (ffprobe v aplikaci není)
async function probe(file) {
  // FFmpeg bez výstupního souboru vždy skončí „chybou“ – potřebujeme celý výpis, ne jen konec
  const s = await new Promise(res => {
    let err = ''; const p = spawn(FF, ['-hide_banner', '-i', file], { stdio: ['ignore', 'ignore', 'pipe'] });
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => res('ERROR ' + e.message)); p.on('close', () => res(err));
  });
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(s), v = /Video: .*?, (\d{2,5})x(\d{2,5})[ ,]/.exec(s), f = /([\d.]+) fps/.exec(s);
  return {
    duration: m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0,
    w: v ? +v[1] : 0, h: v ? +v[2] : 0, fps: f ? +f[1] : 0,
    video: /Stream #.*Video:/.test(s) && !/Video: (mjpeg|png).*attached pic/.test(s), audio: /Stream #.*Audio:/.test(s),
    error: m ? '' : (s.trim().split('\n').slice(-2).join(' ') || 'FFmpeg nic nevrátil').slice(0, 300),
  };
}

/* ---------- soubory ---------- */
const MEDIA = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'mxf', 'mts', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'];
ipcMain.handle('st:open', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Video a zvuk', extensions: MEDIA }, { name: 'Projekt Střih AI', extensions: ['strih'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  return r.filePaths[0];
});
ipcMain.handle('st:probe', async (e, file) => ({ path: file, name: path.basename(file), ...(await probe(file)) }));
ipcMain.handle('st:exists', (e, file) => { try { return fs.existsSync(file); } catch (er) { return false; } });
ipcMain.handle('st:relink', async (e, name) => {
  const r = await dialog.showOpenDialog(win, { title: 'Kde je soubor ' + name + '?', properties: ['openFile'], filters: [{ name: 'Video a zvuk', extensions: MEDIA }] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('st:readProject', (e, file) => JSON.parse(fs.readFileSync(file, 'utf8')));
ipcMain.handle('st:saveProject', async (e, { data, file, as }) => {
  if (!file || as) {
    const r = await dialog.showSaveDialog(win, { defaultPath: file || 'projekt.strih', filters: [{ name: 'Projekt Střih AI', extensions: ['strih'] }] });
    if (r.canceled) return null; file = r.filePath;
  }
  fs.writeFileSync(file, JSON.stringify(data)); return file;
});
ipcMain.handle('st:saveText', async (e, { name, text, ext }) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
  if (r.canceled) return null; fs.writeFileSync(r.filePath, text); return r.filePath;
});
ipcMain.handle('st:autosave', (e, data) => { try { fs.writeFileSync(path.join(app.getPath('userData'), 'autosave.json'), JSON.stringify(data)); return true; } catch (er) { return false; } });
ipcMain.handle('st:autoload', () => { try { return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'autosave.json'), 'utf8')); } catch (er) { return null; } });
ipcMain.handle('st:show', (e, file) => shell.showItemInFolder(file));
ipcMain.handle('st:info', () => ({ version: app.getVersion(), platform: process.platform, whisper: !!whisperBin(), cpus: os.cpus().length }));

/* ---------- průběh zvuku (waveform): 100 hodnot za sekundu ---------- */
ipcMain.handle('st:wave', async (e, file) => {
  const rate = 8000, per = 80;   // 8 kHz, 80 vzorků = 10 ms
  return new Promise((res, rej) => {
    const p = spawn(FF, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const peaks = []; let rest = Buffer.alloc(0);
    p.stdout.on('data', d => {
      const b = rest.length ? Buffer.concat([rest, d]) : d; const n = Math.floor(b.length / (per * 2));
      for (let i = 0; i < n; i++) { let mx = 0; for (let j = 0; j < per; j++) { const v = Math.abs(b.readInt16LE((i * per + j) * 2)); if (v > mx) mx = v; } peaks.push(mx / 32768); }
      rest = b.subarray(n * per * 2);
    });
    p.on('error', rej);
    p.on('close', () => res(Float32Array.from(peaks)));
  });
});

/* ---------- modely ---------- */
ipcMain.handle('st:models', () => MODELS.map(m => ({ id: m.id, name: m.name, size: m.size, have: !!modelPath(m), bundled: fs.existsSync(path.join(MODELS_BUNDLED, m.file)) })));
let dl = null;
ipcMain.handle('st:modelGet', async (e, id) => {
  const m = MODELS.find(x => x.id === id); if (!m) return { ok: false, error: 'neznámý model' };
  if (modelPath(m)) return { ok: true };
  if (dl) return { ok: false, error: 'už se stahuje' };
  fs.mkdirSync(MODELS_USER(), { recursive: true });
  const tmp = path.join(MODELS_USER(), m.file + '.part'), url = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/' + m.file;
  dl = { id };
  try {
    const r = await net.fetch(url); if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
    const total = +r.headers.get('content-length') || m.size * 1e6; let got = 0, last = -1;
    const out = fs.createWriteStream(tmp), rd = r.body.getReader();
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      got += value.length; if (!out.write(Buffer.from(value))) await new Promise(ok => out.once('drain', ok));
      const pct = Math.floor(got / total * 100); if (pct !== last) { last = pct; send('st:modelProgress', { id, pct }); }
    }
    await new Promise(ok => out.end(ok));
    if (got < total * 0.98) throw new Error('stažení se nedokončilo');
    fs.renameSync(tmp, path.join(MODELS_USER(), m.file));
    return { ok: true };
  } catch (er) { try { fs.unlinkSync(tmp); } catch (x) {} return { ok: false, error: er.message }; }
  finally { dl = null; }
});

/* ---------- přepis (whisper.cpp) ---------- */
let job = null;
ipcMain.handle('st:transcribe', async (e, { file, lang, model, prompt, from, to }) => {
  const bin = whisperBin(); if (!bin) return { ok: false, error: 'V aplikaci chybí whisper-cli' };
  const m = MODELS.find(x => x.id === model) || MODELS[0], mp = modelPath(m) || modelPath(MODELS[0]);
  if (!mp) return { ok: false, error: 'Chybí model pro přepis' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strih-')), wav = path.join(dir, 'a.wav'), outBase = path.join(dir, 'out');
  job = { cancel: false, sig: {} };
  try {
    send('st:tprogress', { phase: 'audio', pct: 0 });
    const cut = from != null ? ['-ss', String(from), '-to', String(to)] : [];
    await run(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...cut, '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], { signal: job.sig });
    if (job.cancel) throw new Error('zrušeno');
    const threads = String(Math.max(2, Math.min(8, os.cpus().length - 1)));
    const args = ['-m', mp, '-f', wav, '-l', lang || 'auto', '-t', threads, '-ml', '1', '-sow', '-ojf', '-of', outBase, '-pp', '-np'];
    if (prompt) args.push('--prompt', prompt);
    send('st:tprogress', { phase: 'whisper', pct: 0, model: m.id });
    await run(bin, args, {
      signal: job.sig,
      onErr: s => { const r = /progress\s*=\s*(\d+)%/g; let x, last = null; while ((x = r.exec(s))) last = +x[1]; if (last != null) send('st:tprogress', { phase: 'whisper', pct: last }); },
    });
    if (job.cancel) throw new Error('zrušeno');
    const j = JSON.parse(fs.readFileSync(outBase + '.json', 'utf8'));
    const off = from || 0, words = [];
    for (const seg of j.transcription || []) {
      const text = String(seg.text || '').replace(/\s+/g, ' ');
      if (!text.trim() || /^\s*\[.*\]\s*$/.test(text)) continue;   // [hudba], [BLANK_AUDIO]
      const toks = (seg.tokens || []).filter(t => !/^\[_|^\[/.test(t.text || ''));
      const p = toks.length ? toks.reduce((a, t) => a + (t.p || 0), 0) / toks.length : 1;
      words.push({ w: text.trim(), sp: /^\s/.test(text), s: off + seg.offsets.from / 1000, e: off + seg.offsets.to / 1000, p: +p.toFixed(3) });
    }
    return { ok: true, words, lang: (j.result && j.result.language) || lang || '' };
  } catch (er) { return { ok: false, error: er.message }; }
  finally { job = null; try { fs.rmSync(dir, { recursive: true, force: true }); } catch (x) {} }
});
ipcMain.handle('st:cancel', () => { if (job) { job.cancel = true; try { job.sig.p && job.sig.p.kill(); } catch (e) {} } if (exp) { exp.cancel = true; try { exp.p && exp.p.kill(); } catch (e) {} } });

/* ---------- export videa / zvuku ---------- */
let exp = null;
ipcMain.handle('st:exportMedia', async (e, { file, segs, kind, quality, scale, name }) => {
  const ext = kind === 'audio' ? 'm4a' : kind === 'wav' ? 'wav' : 'mp4';
  const r = await dialog.showSaveDialog(win, { defaultPath: (name || 'strih') + '.' + ext, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
  if (r.canceled) return { ok: false, canceled: true };
  const out = r.filePath, info = await probe(file);
  const hasV = info.video && kind === 'video', hasA = info.audio;
  if (!hasV && !hasA) return { ok: false, error: 'Soubor nemá obraz ani zvuk' };
  const g = require('./graph.js')(segs, hasV, hasA, scale);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strih-x-')), script = path.join(dir, 'graph.txt'); fs.writeFileSync(script, g);
  const total = segs.reduce((a, [s, t]) => a + (t - s), 0);
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-filter_complex_script', script];
  if (hasV) args.push('-map', '[v]', '-c:v', 'libx264', '-preset', quality === 'best' ? 'slow' : 'veryfast', '-crf', quality === 'small' ? '26' : quality === 'best' ? '17' : '20', '-pix_fmt', 'yuv420p');
  if (hasA) args.push('-map', '[a]', ...(kind === 'wav' ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '192k']));
  if (ext !== 'wav') args.push('-movflags', '+faststart');
  args.push('-progress', 'pipe:1', '-nostats', out);
  exp = { cancel: false };
  try {
    await new Promise((res, rej) => {
      const p = spawn(FF, args, { stdio: ['ignore', 'pipe', 'pipe'] }); exp.p = p; let err = '';
      p.stdout.on('data', d => { const m = /out_time_us=(\d+)/.exec(String(d)) || /out_time_ms=(\d+)/.exec(String(d)); if (m) send('st:xprogress', Math.min(100, Math.round(+m[1] / 1e6 / total * 100))); });
      p.stderr.on('data', d => { err = (err + d).slice(-3000); });
      p.on('error', rej); p.on('close', c => c === 0 ? res() : rej(new Error(exp.cancel ? 'zrušeno' : (err.trim().split('\n').pop() || 'chyba ' + c))));
    });
    return { ok: true, out };
  } catch (er) { try { fs.unlinkSync(out); } catch (x) {} return { ok: false, error: er.message }; }
  finally { exp = null; try { fs.rmSync(dir, { recursive: true, force: true }); } catch (x) {} }
});
