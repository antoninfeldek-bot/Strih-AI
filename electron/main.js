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
  const vc = /Stream #[^\n]*Video: (\w+)/.exec(s);
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(s), v = /Video: .*?, (\d{2,5})x(\d{2,5})[ ,]/.exec(s), f = /([\d.]+) fps/.exec(s);
  return {
    duration: m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0,
    w: v ? +v[1] : 0, h: v ? +v[2] : 0, fps: f ? +f[1] : 0,
    video: /Stream #.*Video:/.test(s) && !/Video: (mjpeg|png).*attached pic/.test(s), audio: /Stream #.*Audio:/.test(s),
    vcodec: vc ? vc[1] : '',
    error: m ? '' : (s.trim().split('\n').slice(-2).join(' ') || 'FFmpeg nic nevrátil').slice(0, 300),
  };
}

/* ---------- soubory ---------- */
const MEDIA = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'mxf', 'mts', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'];
ipcMain.handle('st:open', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Video, zvuk nebo projekt', extensions: [...MEDIA, 'strih'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  return r.filePaths;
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

/* ---------- náhledová kopie (když přehrávač formát neumí nebo se trhá) ----------
   H.264 720p, klíčový snímek každých 0,5 s → okamžité skoky na střihy. Export jde vždy z originálu. */
let px = null;
ipcMain.handle('st:proxy', async (e, file) => {
  const dir = path.join(app.getPath('userData'), 'proxy'); fs.mkdirSync(dir, { recursive: true });
  let st = { size: 0, mtimeMs: 0 }; try { st = fs.statSync(file); } catch (x) {}
  const key = require('crypto').createHash('md5').update(file + st.size + st.mtimeMs).digest('hex').slice(0, 16), out = path.join(dir, key + '.mp4');
  if (fs.existsSync(out)) return { ok: true, path: out };
  if (px) return { ok: false, error: 'už se připravuje' };
  const info = await probe(file), tmp = out + '.part.mp4';
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', file];
  if (info.video) args.push('-map', '0:v:0', '-vf', 'scale=-2:min(720\\,ih)', '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'fastdecode', '-crf', '26', '-g', '15', '-pix_fmt', 'yuv420p');
  else args.push('-vn');
  if (info.audio) args.push('-map', '0:a:0', '-c:a', 'aac', '-b:a', '128k');
  args.push('-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', tmp);
  px = {};
  try {
    await new Promise((res, rej) => {
      const p = spawn(FF, args, { stdio: ['ignore', 'pipe', 'pipe'] }); px.p = p; let err = '';
      p.stdout.on('data', d => { const m = /out_time_us=(\d+)/.exec(String(d)); if (m && info.duration) send('st:pprogress', Math.min(99, Math.round(+m[1] / 1e6 / info.duration * 100))); });
      p.stderr.on('data', d => { err = (err + d).slice(-2000); });
      p.on('error', rej); p.on('close', c => c === 0 ? res() : rej(new Error(err.trim().split('\n').pop() || 'chyba ' + c)));
    });
    fs.renameSync(tmp, out); return { ok: true, path: out };
  } catch (er) { try { fs.unlinkSync(tmp); } catch (x) {} return { ok: false, error: er.message }; }
  finally { px = null; }
});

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
// stažení velkého souboru: navazuje po výpadku (Range), hlídá zaseknutí, až 8 pokusů
async function download({ url, dest, sizeMB, id, channel }) {
  if (dl) return { ok: false, error: 'už se stahuje jiný model' };
  const tmp = dest + '.part'; dl = { id }; let lastErr = '';
  try {
    for (let attempt = 0; attempt < 8; attempt++) {
      let have = 0; try { have = fs.statSync(tmp).size; } catch (x) {}
      const ac = new AbortController(); let stall = null;
      const kick = () => { clearTimeout(stall); stall = setTimeout(() => ac.abort(), 30000); };   // 30 s bez dat = zaseklé
      try {
        kick();
        const r = await net.fetch(url, { headers: have ? { Range: 'bytes=' + have + '-' } : {}, signal: ac.signal });
        if (r.status === 416) { clearTimeout(stall); break; }   // už je celé
        if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
        if (have && r.status !== 206) have = 0;                // server nenavázal → od začátku
        const len = +r.headers.get('content-length') || 0, total = len ? have + len : 0;
        const out = fs.createWriteStream(tmp, { flags: have ? 'a' : 'w' }), rd = r.body.getReader();
        let got = have, last = -1;
        try {
          for (;;) {
            const { done, value } = await rd.read(); if (done) break;
            kick(); got += value.length;
            if (!out.write(Buffer.from(value))) await new Promise(ok => out.once('drain', ok));
            const pct = total ? Math.floor(got / total * 100) : 0;
            if (pct !== last) { last = pct; send(channel, { id, pct, mb: Math.round(got / 1e6), retry: attempt > 0 && got - have < 2e6 }); }
          }
        } finally { clearTimeout(stall); await new Promise(ok => out.end(ok)); }
        if (total && got < total) throw new Error('spojení přerušeno');
        break;
      } catch (er) {
        clearTimeout(stall); lastErr = ac.signal.aborted ? 'spojení se zaseklo' : er.message;
        if (attempt === 7) throw new Error(lastErr);
        send(channel, { id, pct: 0, mb: 0, retry: true });
        await new Promise(ok => setTimeout(ok, 2000 + attempt * 2000));
      }
    }
    const sz = fs.statSync(tmp).size;
    if (sz < sizeMB * 0.9e6) throw new Error('soubor je neúplný (' + Math.round(sz / 1e6) + ' MB)');
    fs.renameSync(tmp, dest);
    return { ok: true };
  } catch (er) { return { ok: false, error: er.message || lastErr }; }   // .part zůstane – příště se naváže
  finally { dl = null; }
}
ipcMain.handle('st:modelGet', async (e, id) => {
  const m = MODELS.find(x => x.id === id); if (!m) return { ok: false, error: 'neznámý model' };
  if (modelPath(m)) return { ok: true };
  fs.mkdirSync(MODELS_USER(), { recursive: true });
  return download({ url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/' + m.file, dest: path.join(MODELS_USER(), m.file), sizeMB: m.size, id, channel: 'st:modelProgress' });
});
require('./ai.js')({ ipcMain, send, BIN, exe, download });

/* ---------- export střihu z víc záběrů (varianty, hrubý střih) ---------- */
const FONTS = app.isPackaged ? path.join(process.resourcesPath, 'fonts') : path.join(__dirname, '..', 'fonts');
ipcMain.handle('st:exportEdit', async (e, { files, pieces, W, H, fit, cx, ass, quality, name }) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: (name || 'strih') + '.mp4', filters: [{ name: 'MP4', extensions: ['mp4'] }] });
  if (r.canceled) return { ok: false, canceled: true };
  const out = r.filePath, inputs = [];
  for (const f of files) { const i = await probe(f); inputs.push({ hasV: i.video, hasA: i.audio }); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strih-e-'));
  try {
    if (ass) { fs.writeFileSync(path.join(dir, 'edit.ass'), ass); fs.mkdirSync(path.join(dir, 'fonts')); for (const f of fs.readdirSync(FONTS)) if (/\.ttf$/i.test(f)) fs.copyFileSync(path.join(FONTS, f), path.join(dir, 'fonts', f)); }
    const g = require('./editgraph.js')({ inputs, pieces, W, H, fit, cx, ass: !!ass });
    fs.writeFileSync(path.join(dir, 'graph.txt'), g);
    const total = pieces.reduce((a, p) => a + (p.e - p.s), 0);
    const args = ['-hide_banner', '-loglevel', 'error', '-y'];
    for (const f of files) args.push('-i', f);
    args.push('-filter_complex_script', 'graph.txt', '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', quality === 'best' ? 'slow' : 'veryfast', '-crf', quality === 'best' ? '17' : '20',
      '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', out);
    exp = { cancel: false };
    await new Promise((res, rej) => {
      const p = spawn(FF, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] }); exp.p = p; let err = '';
      p.stdout.on('data', d => { const m = /out_time_us=(\d+)/.exec(String(d)); if (m) send('st:xprogress', Math.min(100, Math.round(+m[1] / 1e6 / total * 100))); });
      p.stderr.on('data', d => { err = (err + d).slice(-3000); });
      p.on('error', rej); p.on('close', c => c === 0 ? res() : rej(new Error(exp.cancel ? 'zrušeno' : (err.trim().split('\n').pop() || 'chyba ' + c))));
    });
    return { ok: true, out };
  } catch (er) { try { fs.unlinkSync(out); } catch (x) {} return { ok: false, error: er.message }; }
  finally { exp = null; try { fs.rmSync(dir, { recursive: true, force: true }); } catch (x) {} }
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
