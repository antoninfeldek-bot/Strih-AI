'use strict';
/* ================= Střih AI – okno aplikace =================
   Otevřeš video → offline přepis (whisper.cpp) → stříháš mazáním slov v textu → export videa, titulků, EDL. */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]));
const p2 = n => String(Math.floor(n)).padStart(2, '0');
const fmt = (x, ms) => { x = Math.max(0, x || 0); const h = Math.floor(x / 3600); return (h ? h + ':' : '') + p2(x / 60 % 60) + ':' + p2(x % 60) + (ms ? '.' + String(Math.floor((x % 1) * 10)) : ''); };
const NATIVE = !!window.st;

const uid = () => Math.random().toString(36).slice(2, 9);
const P = {   // projekt: víc záběrů (clips); media / words / cuts ukazují na právě otevřený záběr
  file:null, clips:[], cur:0, edits:[], media:null, words:[], cuts:[], lang:'auto', model:'base',
  opt:{pauseOn:true, pauseMax:0.8, pauseKeep:0.3, trim:true, pad:0.05, fillWords:false},
};
const U = {segs:[], wave:null, undo:[], redo:[], playCuts:true, hideCut:false, showLow:true, search:'', hits:[], sel:null, zoom:1, busy:null, dirty:false, models:[], cur:-1, tlSel:null, showSub:true, view:'doc'};

/* ---------- pomocné ---------- */
function toast(t, ms) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => { d.style.opacity = 0; setTimeout(() => d.remove(), 400); }, ms || 2600); }
function dialogBox(title, html, ok) {
  return new Promise(res => {
    const d = document.createElement('dialog');
    d.innerHTML = `<form method="dialog"><h2>${title}</h2>${html}<div class="btns"><button value="cancel">${T('Zrušit')}</button><button value="ok" class="pri">${ok || T('OK')}</button></div></form>`;
    document.body.appendChild(d); d.showModal();
    d.addEventListener('close', () => { const f = new FormData(d.querySelector('form')); const o = Object.fromEntries(f.entries()); d.querySelectorAll('input[type=checkbox]').forEach(c => { o[c.name] = c.checked; }); d.remove(); res(d.returnValue === 'ok' ? o : null); });
  });
}
const dirty = (v = true) => { U.dirty = v; window.__dirty = v && !!P.media; drawStats(); };

/* ---------- výpočet střihu ---------- */
function recalc() {
  U.segs = P.media ? EDIT.keep(P.words, P.cuts, Object.assign({dur:P.media.duration}, P.opt)) : [];
  drawStats(); drawTimeline();
}
function snapshot() { return JSON.stringify({c:P.words.map(w => w.cut ? 1 : 0).join(''), t:P.words.map(w => w.w), cuts:P.cuts}); }
function pushUndo() { U.undo.push(snapshot()); if (U.undo.length > 200) U.undo.shift(); U.redo = []; }
function restoreSnap(s) { const o = JSON.parse(s); P.words.forEach((w, i) => { w.cut = o.c[i] === '1'; w.w = o.t[i]; }); P.cuts = o.cuts; }
function undo() { if (!U.undo.length) return; U.redo.push(snapshot()); restoreSnap(U.undo.pop()); afterEdit(); }
function redo() { if (!U.redo.length) return; U.undo.push(snapshot()); restoreSnap(U.redo.pop()); afterEdit(); }
function afterEdit() { U.ver = (U.ver || 0) + 1; dirty(); recalc(); renderDoc(); renderTools(); }
function setCut(idx, cut) { if (!idx.length) return; pushUndo(); idx.forEach(i => { if (P.words[i]) P.words[i].cut = cut; }); afterEdit(); }

/* ---------- záběry ---------- */
function syncBack() { const c = P.clips[P.cur]; if (c) { c.media = P.media; c.words = P.words; c.cuts = P.cuts; c.wave = U.wave; } }
function selectClip(i, keepView) {
  if (!P.clips[i]) return; if (window.AI) AI.stopSeq();
  syncBack(); P.cur = i; const c = P.clips[i];
  P.media = c.media; P.words = c.words; P.cuts = c.cuts; U.wave = c.wave || null; U.undo = []; U.redo = []; U.tlSel = null; U.hits = []; U.search = '';
  if (!keepView && U.view === 'edit') U.view = 'doc';
  const ov = $('#vid'); if (ov) { ov.pause(); ov.removeAttribute('src'); ov.load(); ov.remove(); }
  recalc(); render(); loadMedia(); if (!U.wave) loadWave();
}
async function addClips(files) {
  const bad = [];
  for (const f of files) {
    const m = await st.probe(f);
    if (!m.duration) { bad.push(m.name + (m.error ? ' – ' + m.error : '')); continue; }
    P.clips.push({id:uid(), media:m, words:[], cuts:[]});
  }
  if (bad.length) alert(T('Tyhle soubory neumím otevřít:') + '\n\n' + bad.join('\n'));
}
function removeClip(i) {
  const c = P.clips[i]; if (!c) return;
  if (!confirm(T('Odebrat záběr z projektu?') + '\n' + c.media.name)) return;
  syncBack(); P.clips.splice(i, 1);
  P.edits.forEach(e => { e.pieces = e.pieces.filter(p => p.ci !== i).map(p => p.ci > i ? Object.assign(p, {ci:p.ci - 1}) : p); });
  dirty();
  if (!P.clips.length) { Object.assign(P, {media:null, words:[], cuts:[], cur:0}); render(); return; }
  P.cur = -1; selectClip(Math.min(i, P.clips.length - 1));
}

/* ---------- otevření ---------- */
// otevřít / přidat záběry: když je projekt otevřený, nové soubory se PŘIDAJÍ jako další záběry
async function openFile(files, fresh) {
  if (!files) files = await st.open(); if (!files) return;
  if (!Array.isArray(files)) files = [files];
  const proj = files.find(f => /\.strih$/i.test(f)); if (proj) return openProject(proj);
  if (!P.clips.length || fresh) {
    if (P.clips.length && U.dirty && !confirm(T('Projekt má neuložené změny. Začít nový?'))) return;
    syncBack(); Object.assign(P, {file:null, clips:[], edits:[], cur:0, media:null, words:[], cuts:[]});
    await addClips(files); if (!P.clips.length) { render(); return; }
    P.cur = -1; dirty(false); selectClip(0); return;
  }
  const n = P.clips.length; await addClips(files);
  if (P.clips.length > n) { dirty(); toast('➕ ' + T('Přidáno záběrů') + ': ' + (P.clips.length - n)); selectClip(n); }
}
async function openProject(file) {
  const d = await st.readProject(file);
  if (!d || !(d.media || d.clips)) { alert(T('Tohle není projekt Střih AI.')); return; }
  await loadProj(d, file); dirty(false);
}
const projData = () => { syncBack(); return {v:2, app:'strih-ai', clips:P.clips.map(c => ({id:c.id, media:c.media, words:c.words, cuts:c.cuts})), cur:P.cur, edits:P.edits, lang:P.lang, model:P.model, opt:P.opt}; };
async function loadProj(d, file) {
  const clips = d.clips || [{id:uid(), media:d.media, words:d.words || [], cuts:d.cuts || []}];   // v1 = jeden záběr
  for (const c of clips) if (!(await st.exists(c.media.path))) { const np = await st.relink(c.media.name); if (!np) return false; c.media.path = np; c.media.proxy = null; }
  if (window.AI) AI.stopSeq();
  Object.assign(P, {file:file || null, clips, edits:d.edits || [], lang:d.lang || 'auto', model:d.model || 'base', cur:-1}); Object.assign(P.opt, d.opt || {});
  selectClip(Math.min(d.cur || 0, clips.length - 1)); return true;
}
async function saveProject(as) {
  if (!P.media) return;
  const f = await st.saveProject({data:projData(), file:P.file, as}); if (!f) return;
  P.file = f; dirty(false); toast('💾 ' + T('Uloženo'));
}
// formáty, které přehrávač v aplikaci neumí → rovnou náhledová kopie
const NOPLAY = ['prores', 'dnxhd', 'mpeg2video', 'dvvideo', 'cfhd', 'v210', 'rawvideo', 'mpeg4', 'msmpeg4v3', 'wmv3', 'vc1', 'h263'];
function loadMedia() {
  const v = $('#vid'); if (!v || !P.media) return;
  clearTimeout(U.loadT); U.proxyTried = false;
  const set = p => { v.src = st.fileUrl(p); v.load(); };
  const fallback = why => { if (U.proxyTried) return; U.proxyTried = true; makeProxy(why); };
  v.onloadedmetadata = () => { clearTimeout(U.loadT); if (!P.media.duration) P.media.duration = v.duration; if (P.media.video && !v.videoWidth) fallback('video'); recalc(); };
  v.onerror = () => fallback('error');
  if (P.media.proxy) { st.exists(P.media.proxy).then(ok => ok ? set(P.media.proxy) : (P.media.proxy = null, loadMedia())); return; }
  if (P.media.video && NOPLAY.includes(P.media.vcodec)) { fallback('codec'); return; }
  set(P.media.path);
  U.loadT = setTimeout(() => { if (v.readyState < 1) fallback('timeout'); }, 6000);
}
async function makeProxy(why) {
  const box = $('#pxBox'); if (box) { box.hidden = false; box.innerHTML = `<div>⚡ ${T('Připravuji plynulý náhled…')}</div><div class="prog"><i id="pxProg"></i></div><small>${why === 'manual' ? '' : T('Tenhle formát přehrávač neumí přímo. Export bude dál z originálu v plné kvalitě.')}</small>`; }
  const r = await st.proxy(P.media.path);
  if (box) box.hidden = true;
  if (!r.ok) { toast(T('Náhled se nepodařilo připravit:') + ' ' + r.error, 6000); return; }
  P.media.proxy = r.path; dirty(); const v = $('#vid'); const t = v.currentTime || 0; v.src = st.fileUrl(r.path); v.load(); v.onloadeddata = () => { v.currentTime = t; v.onloadeddata = null; };
  toast('⚡ ' + T('Náhled je připravený'));
}
async function loadWave() { try { U.wave = await st.wave(P.media.path); drawTimeline(); } catch (e) {} }

/* ---------- přepis ---------- */
async function transcribeAll() {
  syncBack(); const list = P.clips.map((c, i) => i).filter(i => !P.clips[i].words.length); if (!list.length) return;
  U.batch = {n:list.length, i:0, done:0};
  for (const i of list) {
    if (!U.batch) break;                                   // zrušeno
    U.batch.i++; if (P.cur !== i) selectClip(i, true);
    await transcribe(true); if (!P.clips[i].words.length) break;   // chyba nebo zrušeno → stop
    U.batch && U.batch.done++;
  }
  const done = U.batch ? U.batch.done : 0; U.batch = null; render();
  if (done > 1) toast('✅ ' + T('Přepsáno záběrů') + ': ' + done);
  if (window.AI) AI.draw();
}
async function transcribe(batch) {
  const prompt = U.fill !== false ? (P.lang === 'en' ? 'Um, uh, so, like, you know, I mean, hmm.' : 'Ehm, no, takže, hm, jakoby, prostě, ééé, vlastně.') : '';
  U.busy = {kind:'t', phase:'audio', pct:0}; render();
  const r = await st.transcribe({file:P.media.path, lang:P.lang, model:P.model, prompt});
  U.busy = null;
  if (!r.ok) { render(); if (r.error !== 'zrušeno') alert(T('Přepis selhal:') + ' ' + r.error); return; }
  if (!r.words.length) { render(); alert(T('V nahrávce jsem nenašel žádnou řeč.')); return; }
  pushUndo(); P.words = r.words.map(w => Object.assign(w, {cut:false})); if (r.lang && P.lang === 'auto') P.detected = r.lang; syncBack();
  dirty(); recalc(); render(); if (!batch) toast('✅ ' + T('Přepsáno') + ': ' + P.words.length + ' ' + T('slov'));
}

/* ---------- vykreslení ---------- */
function render() {
  const has = !!P.media;
  const keepVid = $('#vid');   // přehrávač si nechat (jinak se ztratí načtené video a pozice)
  if (keepVid) keepVid.remove();
  $('#app').innerHTML = `
  <header>
    <span class="logo">✂ Střih <b>AI</b></span>
    <button data-a="open">📂 ${T('Otevřít')}</button>
    <button data-a="save" ${has ? '' : 'disabled'}>💾 ${T('Uložit')}</button>
    <button class="ghost" data-a="undo" title="${T('Zpět')} (Ctrl+Z)" ${has ? '' : 'disabled'}>↶</button>
    <button class="ghost" data-a="redo" title="${T('Znovu')} (Ctrl+Shift+Z)" ${has ? '' : 'disabled'}>↷</button>
    <span class="sp"></span><span class="stats" id="stats"></span><span class="sp"></span>
    <button class="pri" data-a="export" ${has && P.words.length ? '' : 'disabled'}>⬇ ${T('Export')}</button>
    <button class="ghost" data-a="lang">🌐 ${I18N.lang === 'en' ? 'CZ' : 'EN'}</button>
    <button class="ghost" data-a="help">?</button>
  </header>
  <main>${has ? `
    <section class="left">
      <div class="player"><video id="vid" playsinline preload="auto"></video>${P.media.video ? '' : '<div class="aonly">🎙</div>'}<div class="sub" id="sub"></div><div class="pxbox" id="pxBox" hidden></div></div>
      <div class="transport">
        <button data-a="back">⏪ 5 s</button><button class="pri" data-a="play" id="bPlay">▶</button><button data-a="fwd">5 s ⏩</button>
        <span class="time" id="time">00:00 / 00:00</span>
        <button class="${U.playCuts ? 'on' : ''}" data-a="pcuts" title="P">✂ ${T('Přehrávat se střihy')}</button>
        <select id="rate" title="${T('Rychlost')}"><option>0.75</option><option selected>1</option><option>1.25</option><option>1.5</option><option>2</option></select>
        <button class="${U.showSub ? 'on' : ''}" data-a="sub" title="${T('Titulky v náhledu')}">CC</button>
        <button class="ghost" data-a="proxy" title="${T('Když se náhled trhá nebo nehraje: vyrobí lehkou kopii jen pro přehrávání (export je dál z originálu)')}">⚡</button>
      </div>
      <div class="card" id="clips"></div>
      <div class="card" id="tools"></div>
    </section>
    <div class="split" id="split"></div>
    <section class="right">
      <div class="rtabs"><button class="${U.view === 'doc' ? 'on' : ''}" data-v="doc">📝 ${T('Přepis')}</button><button class="${U.view !== 'doc' ? 'on' : ''}" data-v="ai">✨ ${T('AI střih')}${P.edits.length ? ` <span class="badge">${P.edits.length}</span>` : ''}</button></div>
      ${U.view === 'doc' ? `<div class="tbar" id="tbar"></div>
      <div class="doc ${U.hideCut ? 'hidecut' : ''} ${U.showLow ? 'showlow' : ''}" id="doc" tabindex="0"></div>` : U.view === 'ai' ? `<div class="aiscroll" id="aiPanel"></div>` : `<div class="aiscroll" id="editView"></div>`}
    </section>` : `<section style="grid-column:1/-1">${emptyHtml()}</section>`}
  </main>
  <footer ${has ? '' : 'hidden'}><div class="tlbar"><span>${T('Časová osa')}</span><span class="dim">· ${T('táhni = vybrat úsek, klik = přejít')}</span><span class="sp"></span>
    <span id="tlSelBox"></span><button class="ghost" data-a="zout">−</button><button class="ghost" data-a="zin">+</button></div>
    <div class="tlw" id="tlw"><canvas id="tl"></canvas></div></footer>`;
  if (has && keepVid && keepVid.src) { const nv = $('#vid'); nv.replaceWith(keepVid); keepVid.id = 'vid'; }
  if (has) { renderTbar(); renderDoc(); renderClips(); renderTools(); bindPlayer(); drawStats(); requestAnimationFrame(drawTimeline); if (U.view === 'ai') AI.panel(); if (U.view === 'edit') AI.editView(); }
  bindDrop();
}
function renderClips() {
  const b = $('#clips'); if (!b) return; syncBack();
  b.innerHTML = `<h3>🎞 ${T('Záběry')} <span class="dim">(${P.clips.length})</span></h3><div class="clist">${P.clips.map((c, i) => `<div class="clip ${i === P.cur ? 'sel' : ''}" data-clip="${i}"><span class="n">${esc(c.media.name)}</span><span class="dim">${fmt(c.media.duration)}</span><span>${c.words.length ? '✓' : (U.busy && U.busy.kind === 't' && i === P.cur ? '⏳' : '<span class="dim">' + T('nepřepsáno') + '</span>')}</span><button class="ghost" data-clipx="${i}" title="${T('Odebrat')}">✕</button></div>`).join('')}</div>
    <div class="row"><button data-a="addclips">➕ ${T('Přidat záběry')}</button>${P.clips.some(c => !c.words.length) && P.clips.length > 1 ? `<button data-a="trall">▶ ${T('Přepsat všechny')}</button>` : ''}</div>`;
}
function emptyHtml() {
  return `<div class="empty"><div class="drop" id="drop"><div class="big">✂️</div><h1 style="margin:6px 0">${T('Střih videa podle textu')}</h1>
    <p class="dim">${T('Otevři video nebo zvuk. Aplikace řeč přepíše přímo v počítači (bez internetu) a ty stříháš tak, že mažeš slova v textu.')}</p>
    <p><button class="pri" data-a="open">📂 ${T('Otevřít video nebo zvuk')}</button></p><p class="dim">${T('nebo soubor přetáhni sem')} · MP4, MOV, MKV, MP3, WAV, M4A…</p>
    <p id="resume"></p></div></div>`;
}
function renderTbar() {
  const b = $('#tbar'); if (!b) return;
  if (!P.words.length) { b.innerHTML = `<b>${T('Přepis')}</b>`; return; }
  b.innerHTML = `<button data-a="cut" title="Delete">✂ ${T('Vystřihnout výběr')}</button><button data-a="uncut">↺ ${T('Vrátit výběr')}</button>
    <input type="search" id="find" placeholder="🔎 ${T('Najít slovo…')}" value="${esc(U.search)}"><span class="dim" id="hits"></span>
    <button data-a="cuthits" ${U.hits.length ? '' : 'disabled'}>✂ ${T('Vystřihnout nalezené')}</button>
    <span class="sp"></span>
    <label class="chk"><input type="checkbox" id="hideCut" ${U.hideCut ? 'checked' : ''}> ${T('Skrýt vystřižené')}</label>
    <label class="chk" title="${T('Slova, kde si přepis není jistý – zkontroluj je')}"><input type="checkbox" id="showLow" ${U.showLow ? 'checked' : ''}> ${T('Nejistá slova')}</label>
    <button class="ghost" data-a="retr" title="${T('Přepsat znovu (třeba přesnějším modelem)')}">⟳</button>`;
}
function paras() {
  const out = []; let cur = null, lastE = -9;
  P.words.forEach((w, i) => {
    const prev = P.words[i - 1];
    if (!cur || w.s - lastE > 1.6 || (prev && /[.!?…]$/.test(prev.w) && (w.s - lastE > 0.8 || cur.length > 60))) { cur = []; out.push(cur); }
    cur.push(i); lastE = w.e;
  });
  return out;
}
function renderDoc() {
  const d = $('#doc'); if (!d) return;
  if (!P.words.length) { d.innerHTML = trHtml(); bindTr(); return; }
  const fill = new Set(EDIT.findFillers(P.words, lang(), P.opt.fillWords)), rep = new Set(EDIT.findRepeats(P.words)), hits = new Set(U.hits);
  const pm = P.opt.pauseMax;
  d.innerHTML = paras().map(ix => `<p class="para"><span class="ts" data-t="${P.words[ix[0]].s}">${fmt(P.words[ix[0]].s)}</span>${ix.map((i, k) => {
    const w = P.words[i], prev = k ? P.words[ix[k - 1]] : null;
    const gap = prev && P.opt.pauseOn && w.s - prev.e > pm ? `<span class="gapmark" title="${T('Pauza se zkrátí')}">⏸${(w.s - prev.e).toFixed(1)}s</span>` : '';
    const cls = 'w' + (w.cut ? ' cut' : '') + (fill.has(i) && !w.cut ? ' fill' : '') + (rep.has(i) && !w.cut ? ' rep' : '') + (w.p < 0.45 ? ' low' : '') + (hits.has(i) ? ' hit' : '');
    return `${gap}${w.sp === false || !k ? '' : ' '}<span class="${cls}" data-i="${i}">${esc(w.w)}</span>`;
  }).join('')}</p>`).join('');
  U.cur = -1;
}
function lang() { return P.lang !== 'auto' ? P.lang : (P.detected || 'cs'); }
function trHtml() {
  const L = [['auto', T('Rozpoznat automaticky')], ['cs', 'Čeština'], ['sk', 'Slovenčina'], ['en', 'English'], ['de', 'Deutsch'], ['pl', 'Polski'], ['fr', 'Français'], ['es', 'Español'], ['it', 'Italiano'], ['uk', 'Українська'], ['ru', 'Русский']];
  if (U.busy && U.busy.kind === 't') return `<div class="empty"><div class="trbox">${U.batch ? `<div class="dim">🎞 ${T('Záběr')} ${U.batch.i} / ${U.batch.n} · ${esc(P.media.name)}</div>` : ''}<h2 style="margin:0">⏳ ${U.busy.phase === 'audio' ? T('Připravuji zvuk…') : T('Přepisuji řeč…')}</h2>
    <div class="prog"><i id="tprog" style="width:${U.busy.pct}%"></i></div><div class="row"><span class="dim" id="tpct">${U.busy.pct} %</span><span class="sp"></span><button data-a="cancel">${T('Zrušit')}</button></div>
    <p class="dim">${T('Běží přímo v tomhle počítači, nic se neposílá na internet. Hodina záznamu trvá podle počítače a modelu zhruba 3–20 minut.')}</p></div></div>`;
  return `<div class="empty"><div class="trbox"><h2 style="margin:0">🎙 ${T('Přepsat řeč na text')}</h2>
    <label>${T('Jazyk')}<select id="trLang">${L.map(([k, n]) => `<option value="${k}" ${k === P.lang ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    <div><div style="margin-bottom:4px">${T('Přesnost')}</div><div class="models" id="models">${U.models.map(m => `<div class="model ${m.id === P.model ? 'sel' : ''}" data-m="${m.id}"><span class="n">${T(m.name)} <span class="dim">· ${m.size} MB</span></span>
      ${m.have ? (m.bundled ? `<span class="dim">${T('v aplikaci')}</span>` : '✓') : `<button data-get="${m.id}" id="get-${m.id}">⬇ ${T('Stáhnout')}</button>`}</div>`).join('') || `<span class="dim">…</span>`}</div>
      <p class="dim" style="margin:6px 0 0">${T('Model se stahuje jen jednou, pak funguje bez internetu. Pro češtinu doporučuju „Nejpřesnější“.')}</p></div>
    <label class="chk"><input type="checkbox" id="trFill" ${U.fill !== false ? 'checked' : ''}> ${T('Zachytit vatu (ehm, hm, ééé) – ať ji jde vystřihnout')}</label>
    ${trBtns()}</div></div>`;
}
function trBtns() {
  const un = P.clips.filter(c => !c.words.length);
  const one = `<button class="${un.length > 1 ? '' : 'pri'}" data-a="tr" style="justify-self:start;padding:9px 18px">▶ ${un.length > 1 ? T('Jen tenhle záběr') : T('Přepsat')} (${fmt(P.media.duration)})</button>`;
  if (un.length < 2) return one;
  const tot = un.reduce((a, c) => a + (c.media.duration || 0), 0);
  return `<div class="row" style="flex-wrap:wrap;gap:8px"><button class="pri" data-a="trall" style="padding:9px 18px">▶ ${T('Přepsat všechny záběry')} (${un.length} · ${fmt(tot)})</button>${one}</div>`;
}
function bindTr() {
  const fc = $('#trFill'); if (fc) fc.onchange = () => { U.fill = fc.checked; };
  const l = $('#trLang'); if (l) l.onchange = () => { P.lang = l.value; };
  if (!U.models.length && NATIVE) st.models().then(m => { U.models = m; if (!m.find(x => x.id === P.model && x.have)) P.model = (m.find(x => x.have) || {id:'base'}).id; renderDoc(); });
}
function renderTools() {
  const b = $('#tools'); if (!b) return;
  if (!P.words.length) { b.innerHTML = `<h3>${T('Nástroje AI')}</h3><p class="dim" style="margin:0">${T('Nejdřív přepiš řeč – vpravo.')}</p>`; return; }
  const fill = EDIT.findFillers(P.words, lang(), P.opt.fillWords).filter(i => !P.words[i].cut), rep = EDIT.findRepeats(P.words);
  const low = P.words.filter(w => w.p < 0.45 && !w.cut).length;
  let pauses = 0, saved = 0;
  for (let i = 1; i < P.words.length; i++) { const g = P.words[i].s - P.words[i - 1].e; if (g > P.opt.pauseMax && !P.words[i].cut && !P.words[i - 1].cut) { pauses++; saved += g - P.opt.pauseKeep; } }
  b.innerHTML = `<h3>✨ ${T('Nástroje AI')}</h3><div class="tools">
    <div class="tool"><span class="ic">🧹</span><span class="t">${T('Vata')} <span class="badge">${fill.length}</span><small>ehm, hm, ééé${P.opt.fillWords ? ', ' + T('jakoby, prostě…') : ''}</small></span>
      <label class="chk"><input type="checkbox" id="fillWords" ${P.opt.fillWords ? 'checked' : ''}> ${T('i slovní vata')}</label><button data-a="cutfill" ${fill.length ? '' : 'disabled'}>✂ ${T('Vystřihnout')}</button></div>
    <div class="tool"><span class="ic">🔁</span><span class="t">${T('Opakovaná slova')} <span class="badge">${rep.length}</span><small>${T('„já já“, „to je to je“')}</small></span><button data-a="cutrep" ${rep.length ? '' : 'disabled'}>✂ ${T('Vystřihnout')}</button></div>
    <div class="tool"><span class="ic">⏸</span><span class="t">${T('Zkrátit pauzy')} <span class="badge">${pauses}</span><small>${T('delší než')} <input type="number" id="pMax" step="0.1" min="0.2" value="${P.opt.pauseMax}"> s → <input type="number" id="pKeep" step="0.05" min="0" value="${P.opt.pauseKeep}"> s · ${T('ušetří')} ${fmt(saved)}</small></span>
      <label class="chk"><input type="checkbox" id="pauseOn" ${P.opt.pauseOn ? 'checked' : ''}> ${T('zapnuto')}</label></div>
    <div class="tool"><span class="ic">✂</span><span class="t">${T('Oříznout ticho na začátku a konci')}</span><label class="chk"><input type="checkbox" id="trim" ${P.opt.trim ? 'checked' : ''}> ${T('zapnuto')}</label></div>
    <div class="tool"><span class="ic">❓</span><span class="t">${T('Nejistá slova')} <span class="badge">${low}</span><small>${T('Dvojklik na slovo = opravit text (čas zůstane).')}</small></span><button data-a="nextlow" ${low ? '' : 'disabled'}>${T('Další')} ↓</button></div>
    <div class="tool"><span class="ic">↺</span><span class="t">${T('Vrátit všechny střihy')}</span><button data-a="resetall">${T('Vrátit')}</button></div>
  </div>`;
}
function drawStats() {
  const s = $('#stats'); if (!s) return;
  if (!P.media) { s.innerHTML = ''; return; }
  const a = P.media.duration, b = U.segs.length ? EDIT.total(U.segs) : a;
  s.innerHTML = `${esc(P.media.name)} · <b>${fmt(a)}</b> → <b>${fmt(b)}</b> ${a - b > 0.5 ? `<span class="dim">(−${fmt(a - b)})</span>` : ''} ${U.dirty ? '' : (P.file ? '<span class="save">✓</span>' : '')}`;
}

/* ---------- přehrávač ---------- */
function bindPlayer() {
  const v = $('#vid'); if (!v) return;
  if (v._bound) { const b = $('#bPlay'); if (b) b.textContent = v.paused ? '▶' : '⏸'; const r = $('#rate'); if (r) { r.value = String(v.playbackRate); r.onchange = e => { v.playbackRate = +e.target.value; }; } return; }
  v._bound = true;
  v.onplay = v.onpause = () => { const b = $('#bPlay'); if (b) b.textContent = v.paused ? '▶' : '⏸'; };
  $('#rate').onchange = e => { v.playbackRate = +e.target.value; };
  const tick = () => {
    if (!document.body.contains(v)) return;
    const t = v.currentTime;
    if (AI.tick(v)) { drawPlayhead(t); requestAnimationFrame(tick); return; }
    if (v.style.transform) v.style.transform = '';
    if (!v.paused && U.playCuts && U.segs.length) {
      // skočit o 2 snímky dřív, ať neproblikne začátek vystřiženého slova
      const seg = U.segs.find(([a, b]) => t >= a - 0.001 && t < b);
      if (!seg || t > seg[1] - 0.04) { const n = EDIT.nextPlay(U.segs, seg ? seg[1] + 0.001 : t); if (n === -1) { v.pause(); if (seg) v.currentTime = seg[1]; } else if (n != null && Math.abs(n - t) > 0.02) v.currentTime = n; }
    }
    const tm = $('#time'); if (tm) { const map = U.playCuts ? EDIT.mapper(U.segs) : null; const o = map ? map(t) : null; tm.textContent = U.playCuts && o != null ? fmt(o) + ' / ' + fmt(EDIT.total(U.segs)) : fmt(t) + ' / ' + fmt(P.media.duration); }
    hiCur(t); drawPlayhead(t); subtitle(t);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
function wordAt(t) { const W = P.words; let lo = 0, hi = W.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (W[m].s <= t) { r = m; lo = m + 1; } else hi = m - 1; } return r >= 0 && t <= W[r].e + (W[r].cut ? 0 : 0.25) ? r : -1; }
function hiCur(t) {
  const i = wordAt(t); if (i === U.cur) return;
  const o = U.cur >= 0 && document.querySelector(`.w[data-i="${U.cur}"]`); if (o) o.classList.remove('cur');
  U.cur = i; const n = i >= 0 && document.querySelector(`.w[data-i="${i}"]`);
  if (n) { n.classList.add('cur'); const d = $('#doc'), r = n.getBoundingClientRect(), dr = d.getBoundingClientRect(); if (!$('#vid').paused && (r.top < dr.top + 40 || r.bottom > dr.bottom - 40)) d.scrollTop += r.top - dr.top - dr.height / 3; }
}
let subCues = null, subKey = '';
function subtitle(t) {
  const el = $('#sub'); if (!el) return;
  if (!U.showSub || !P.words.length) { el.textContent = ''; return; }
  const key = U.ver + ':' + P.words.length; if (key !== subKey) { subKey = key; subCues = EDIT.cues(P.words.filter(w => !w.cut), U.segs, false); }
  const c = subCues.find(c => t >= c.s && t <= c.e + 0.2); el.textContent = c ? c.text : '';
}
function seek(t, play) { const v = $('#vid'); if (!v) return; v.currentTime = Math.max(0, t); if (play) v.play().catch(() => {}); }
function togglePlay() {
  const v = $('#vid'); if (!v) return;
  if (AI.S.seq) { if (v.paused) v.play().catch(() => {}); else v.pause(); return; }
  if (v.paused) { if (U.playCuts && U.segs.length && EDIT.nextPlay(U.segs, v.currentTime) === -1) v.currentTime = U.segs[0][0]; v.play().catch(() => {}); } else v.pause();
}

/* ---------- výběr v textu ---------- */
function selectedWords() {
  const s = getSelection(); if (!s || s.isCollapsed || !s.rangeCount) return [];
  const r = s.getRangeAt(0), out = [];
  const d = $('#doc'); if (!d || !d.contains(r.commonAncestorContainer)) return [];
  d.querySelectorAll('.w').forEach(el => { if (r.intersectsNode(el)) out.push(+el.dataset.i); });
  return out;
}
function cutSel(cut) {
  const ix = selectedWords(); if (!ix.length) { toast(T('Nejdřív v textu označ slova myší.')); return; }
  const c = cut == null ? !ix.every(i => P.words[i].cut) : cut;
  setCut(ix, c); getSelection().removeAllRanges();
}
function editWord(el) {
  const i = +el.dataset.i, w = P.words[i]; if (!w) return;
  el.contentEditable = 'true'; el.classList.add('edit'); el.focus();
  const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  const done = ok => {
    el.contentEditable = 'false'; el.classList.remove('edit');
    const txt = el.textContent.trim();
    if (ok && txt && txt !== w.w) { pushUndo(); w.w = txt; w.p = 1; afterEdit(); } else el.textContent = w.w;
  };
  el.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); done(true); el.blur(); } if (e.key === 'Escape') { done(false); el.blur(); } e.stopPropagation(); };
  el.onblur = () => { if (el.isContentEditable) done(true); };
}
function find(q) {
  U.search = q; const n = EDIT.norm(q);
  U.hits = !n ? [] : (() => {
    const parts = n.split(/\s+/), out = [];
    for (let i = 0; i + parts.length <= P.words.length; i++) { let ok = true; for (let k = 0; k < parts.length; k++) if (EDIT.norm(P.words[i + k].w) !== parts[k] && !(parts.length === 1 && EDIT.norm(P.words[i].w).startsWith(parts[0]) && parts[0].length > 2)) { ok = false; break; } if (ok) for (let k = 0; k < parts.length; k++) out.push(i + k); }
    return out;
  })();
  $$('.w.hit').forEach(e => e.classList.remove('hit')); U.hits.forEach(i => { const e = document.querySelector(`.w[data-i="${i}"]`); if (e) e.classList.add('hit'); });
  const h = $('#hits'); if (h) h.textContent = q ? U.hits.length + '×' : '';
  const b = document.querySelector('[data-a=cuthits]'); if (b) b.disabled = !U.hits.length;
  const f = U.hits.length && document.querySelector(`.w[data-i="${U.hits[0]}"]`); if (f) f.scrollIntoView({block:'center'});
}

/* ---------- časová osa ---------- */
const TL = {pxs:40};
function drawTimeline() {
  const cv = $('#tl'), w = $('#tlw'); if (!cv || !w || !P.media) return;
  const dur = P.media.duration || 1, cw = Math.max(w.clientWidth, Math.round(dur * TL.pxs * U.zoom / 4 * 4) || w.clientWidth);
  TL.width = Math.max(w.clientWidth, Math.min(32000, Math.round(w.clientWidth * U.zoom)));
  const dpr = devicePixelRatio || 1; cv.width = TL.width * dpr; cv.height = 100 * dpr; cv.style.width = TL.width + 'px';
  const x = cv.getContext('2d'); x.scale(dpr, dpr); const W = TL.width, H = 100, sx = W / dur;
  x.fillStyle = '#0b0d12'; x.fillRect(0, 0, W, H);
  // vystřižené části
  x.fillStyle = '#ef444430'; let last = 0;
  for (const [s, e] of U.segs) { if (s > last) x.fillRect(last * sx, 0, (s - last) * sx, H); last = e; }
  if (last < dur) x.fillRect(last * sx, 0, (dur - last) * sx, H);
  // průběh zvuku
  if (U.wave && U.wave.length) {
    const per = U.wave.length / dur; x.fillStyle = '#7c5cffcc';
    for (let px = 0; px < W; px++) {
      const a = Math.floor(px / sx * per), b = Math.max(a + 1, Math.floor((px + 1) / sx * per)); let m = 0;
      for (let k = a; k < b && k < U.wave.length; k++) if (U.wave[k] > m) m = U.wave[k];
      const h = Math.max(1, Math.sqrt(m) * (H - 22)); x.fillRect(px, (H - 12 - h) / 2 + 6, 1, h);
    }
  }
  // slova (při přiblížení)
  if (sx > 25) { x.fillStyle = '#cbd5e1'; x.font = '10px sans-serif'; for (const w of P.words) if (w.s * sx < W) x.fillText(w.w, w.s * sx + 1, H - 3); }
  // ruční výběr
  if (U.tlSel) { x.fillStyle = '#ffffff22'; x.fillRect(U.tlSel[0] * sx, 0, (U.tlSel[1] - U.tlSel[0]) * sx, H); }
  // pravítko
  x.fillStyle = '#5b6273'; x.font = '10px sans-serif';
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find(s => s * sx > 70) || 900;
  for (let t = 0; t < dur; t += step) { x.fillRect(t * sx, 0, 1, 5); x.fillText(fmt(t), t * sx + 2, 12); }
  TL.sx = sx; drawPlayhead();
}
function drawPlayhead(t) {
  const w = $('#tlw'); if (!w || !TL.sx) return;
  let ph = $('#ph'); if (!ph) { ph = document.createElement('div'); ph.id = 'ph'; ph.style.cssText = 'position:absolute;top:0;width:2px;height:100px;background:#fff;pointer-events:none'; w.appendChild(ph); }
  const v = $('#vid'); const x = (t != null ? t : v ? v.currentTime : 0) * TL.sx; ph.style.left = x + 'px';
  if (v && !v.paused && (x < w.scrollLeft || x > w.scrollLeft + w.clientWidth - 20)) w.scrollLeft = x - 40;
}
function bindTimeline() {
  document.addEventListener('pointerdown', e => {
    const cv = e.target.closest && e.target.closest('#tl'); if (!cv || !TL.sx) return;
    const r = cv.getBoundingClientRect(), t0 = (e.clientX - r.left) / TL.sx; let moved = false;
    const mv = ev => { const t1 = (ev.clientX - r.left) / TL.sx; if (Math.abs(t1 - t0) * TL.sx > 4) { moved = true; U.tlSel = [Math.max(0, Math.min(t0, t1)), Math.min(P.media.duration, Math.max(t0, t1))]; drawTimeline(); } };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); if (!moved) { U.tlSel = null; seek(t0); drawTimeline(); } selBox(); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  });
}
function selBox() {
  const b = $('#tlSelBox'); if (!b) return;
  b.innerHTML = U.tlSel ? `${fmt(U.tlSel[0], 1)}–${fmt(U.tlSel[1], 1)} <button data-a="tlcut">✂ ${T('Vystřihnout úsek')}</button> <button data-a="tluncut">↺ ${T('Vrátit úsek')}</button>` : '';
}
function tlCut(cut) {
  if (!U.tlSel) return; const [a, b] = U.tlSel; pushUndo();
  if (cut) { P.cuts.push([+a.toFixed(3), +b.toFixed(3)]); P.words.forEach(w => { if (w.s >= a - 0.02 && w.e <= b + 0.02) w.cut = true; }); }
  else { P.cuts = P.cuts.flatMap(([s, e]) => e <= a || s >= b ? [[s, e]] : [...(s < a ? [[s, a]] : []), ...(e > b ? [[b, e]] : [])]); P.words.forEach(w => { if (w.s >= a - 0.02 && w.e <= b + 0.02) w.cut = false; }); }
  U.tlSel = null; selBox(); afterEdit();
}

/* ---------- export ---------- */
function exportMenu(btn) {
  let m = $('#xmenu'); if (m) { m.remove(); return; }
  m = document.createElement('div'); m.id = 'xmenu'; m.className = 'menu';
  const v = P.media.video;
  m.innerHTML = `${v ? `<button data-x="video">🎬 ${T('Video (MP4)')}</button>` : ''}<button data-x="audio">🎵 ${T('Zvuk (M4A)')}</button><button data-x="wav">🎵 ${T('Zvuk (WAV)')}</button><hr>
    <button data-x="srt">💬 ${T('Titulky SRT – k sestříhanému videu')}</button><button data-x="srt0">💬 ${T('Titulky SRT – k původnímu videu')}</button><button data-x="vtt">💬 ${T('Titulky VTT (web)')}</button><hr>
    <button data-x="txt">📄 ${T('Přepis (text)')}</button><button data-x="txt0">📄 ${T('Celý přepis s časy')}</button><button data-x="edl">🎞 ${T('EDL pro Premiere / DaVinci')}</button>`;
  const r = btn.getBoundingClientRect(); m.style.right = (innerWidth - r.right) + 'px'; m.style.top = (r.bottom + 6) + 'px';
  document.body.appendChild(m);
  m.onclick = e => { const b = e.target.closest('[data-x]'); if (!b) return; m.remove(); doExport(b.dataset.x); };
  setTimeout(() => document.addEventListener('click', function off(ev) { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('click', off); } }), 0);
}
async function doExport(k) {
  const base = P.media.name.replace(/\.[^.]+$/, '') + '-strih';
  if (!U.segs.length) { alert(T('Všechno je vystřižené – není co exportovat.')); return; }
  if (k === 'srt' || k === 'srt0') return st.saveText({name:base + '.srt', ext:'srt', text:EDIT.srt(P.words, U.segs, k === 'srt')}).then(f => f && toast('✅ ' + T('Uloženo')));
  if (k === 'vtt') return st.saveText({name:base + '.vtt', ext:'vtt', text:EDIT.vtt(P.words, U.segs, true)}).then(f => f && toast('✅ ' + T('Uloženo')));
  if (k === 'txt' || k === 'txt0') return st.saveText({name:base + '.txt', ext:'txt', text:EDIT.text(P.words, k === 'txt', k === 'txt0')}).then(f => f && toast('✅ ' + T('Uloženo')));
  if (k === 'edl') return st.saveText({name:base + '.edl', ext:'edl', text:EDIT.edl(U.segs, P.media.name, P.media.fps)}).then(f => f && toast('✅ ' + T('Uloženo')));
  let o = {kind:k, quality:'std', scale:0};
  if (k === 'video') {
    const f = await dialogBox('🎬 ' + T('Export videa'), `<div style="display:grid;gap:10px">
      <label>${T('Kvalita')}<select name="q"><option value="std">${T('Standardní (rychlé)')}</option><option value="best">${T('Nejlepší (pomalejší)')}</option><option value="small">${T('Menší soubor')}</option></select></label>
      <label>${T('Rozlišení')}<select name="s"><option value="0">${T('Původní')} (${P.media.w}×${P.media.h})</option>${P.media.h > 1080 ? '<option value="1080">1080p</option>' : ''}${P.media.h > 720 ? '<option value="720">720p</option>' : ''}</select></label>
      <p class="dim">${T('Délka výsledku')}: <b>${fmt(EDIT.total(U.segs))}</b> · ${U.segs.length} ${T('úseků')}</p></div>`, T('Exportovat'));
    if (!f) return; o.quality = f.q; o.scale = +f.s;
  }
  U.busy = {kind:'x', pct:0}; showBusy();
  const r = await st.exportMedia(Object.assign(o, {file:P.media.path, segs:U.segs, name:base}));
  U.busy = null; showBusy();
  if (r.canceled) return;
  if (!r.ok) { if (r.error !== 'zrušeno') alert(T('Export selhal:') + ' ' + r.error); return; }
  const d = await dialogBox('✅ ' + T('Hotovo'), `<p>${esc(r.out)}</p>`, T('Ukázat ve složce')); if (d) st.show(r.out);
}
function showBusy() {
  let b = $('#xbusy');
  if (!U.busy || U.busy.kind !== 'x') { if (b) b.remove(); return; }
  if (!b) { b = document.createElement('dialog'); b.id = 'xbusy'; b.innerHTML = `<h2>⏳ ${T('Exportuji…')}</h2><div class="prog"><i id="xprog"></i></div><div class="btns"><button id="xc">${T('Zrušit')}</button></div>`; document.body.appendChild(b); b.showModal(); b.querySelector('#xc').onclick = () => st.cancel(); b.addEventListener('cancel', e => e.preventDefault()); }
}

/* ---------- události ---------- */
function bindDrop() {
  const z = document.body;
  z.ondragover = e => { e.preventDefault(); const d = $('#drop'); if (d) d.classList.add('over'); };
  z.ondragleave = () => { const d = $('#drop'); if (d) d.classList.remove('over'); };
  z.ondrop = e => { e.preventDefault(); if (!NATIVE) return; const ps = [...e.dataTransfer.files].map(f => st.pathFor(f) || f.path).filter(Boolean); if (ps.length) openFile(ps); };
}
async function act(a, el) {
  const v = $('#vid');
  switch (a) {
    case 'open': return openFile(null, true);
    case 'addclips': return openFile();
    case 'trall': return transcribeAll();
    case 'save': return saveProject(false);
    case 'undo': return undo(); case 'redo': return redo();
    case 'export': return exportMenu(el);
    case 'lang': I18N.set(I18N.lang === 'en' ? 'cs' : 'en'); return render();
    case 'help': return help();
    case 'play': return togglePlay();
    case 'back': return v && seek(v.currentTime - 5);
    case 'fwd': return v && seek(v.currentTime + 5);
    case 'pcuts': U.playCuts = !U.playCuts; el.classList.toggle('on', U.playCuts); return;
    case 'proxy': if (P.media.proxy) { toast(T('Náhled už je lehká kopie')); return; } return makeProxy('manual');
    case 'sub': U.showSub = !U.showSub; el.classList.toggle('on', U.showSub); return;
    case 'tr': return transcribe();
    case 'retr': if (!confirm(T('Přepsat znovu? Střihy a opravy textu se zahodí (jde vrátit přes Zpět).'))) return; pushUndo(); P.words = []; recalc(); renderTbar(); renderDoc(); renderTools(); return;
    case 'cancel': U.batch = null; return st.cancel();
    case 'cut': return cutSel(true); case 'uncut': return cutSel(false);
    case 'cuthits': setCut([...new Set(U.hits)], true); return;
    case 'cutfill': return setCut(EDIT.findFillers(P.words, lang(), P.opt.fillWords), true);
    case 'cutrep': return setCut(EDIT.findRepeats(P.words), true);
    case 'resetall': if (!confirm(T('Vrátit všechny střihy?'))) return; pushUndo(); P.words.forEach(w => { w.cut = false; }); P.cuts = []; return afterEdit();
    case 'nextlow': { const cur = U.lastLow ?? -1; const i = P.words.findIndex((w, k) => k > cur && w.p < 0.45 && !w.cut); const j = i >= 0 ? i : P.words.findIndex(w => w.p < 0.45 && !w.cut); if (j < 0) return; U.lastLow = j; const e = document.querySelector(`.w[data-i="${j}"]`); if (e) { e.scrollIntoView({block:'center'}); seek(P.words[j].s); } return; }
    case 'tlcut': return tlCut(true); case 'tluncut': return tlCut(false);
    case 'zin': U.zoom = Math.min(64, U.zoom * 2); return drawTimeline();
    case 'zout': U.zoom = Math.max(1, U.zoom / 2); return drawTimeline();
  }
}
function help() {
  dialogBox('? ' + T('Nápověda'), `<table class="help">
    <tr><td><kbd>${T('Mezerník')}</kbd></td><td>${T('přehrát / pauza')}</td></tr>
    <tr><td>${T('klik na slovo')}</td><td>${T('přejít na to místo')}</td></tr>
    <tr><td>${T('označit slova myší')} + <kbd>Delete</kbd></td><td>${T('vystřihnout (znovu = vrátit)')}</td></tr>
    <tr><td>${T('dvojklik na slovo')}</td><td>${T('opravit text (čas zůstane)')}</td></tr>
    <tr><td><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd></td><td>${T('zpět / znovu')}</td></tr>
    <tr><td><kbd>Ctrl</kbd>+<kbd>S</kbd></td><td>${T('uložit projekt')}</td></tr>
    <tr><td><kbd>Ctrl</kbd>+<kbd>F</kbd></td><td>${T('najít slovo')}</td></tr>
    <tr><td><kbd>←</kbd> <kbd>→</kbd></td><td>${T('o 5 s zpět / dopředu')}</td></tr>
    <tr><td><kbd>P</kbd></td><td>${T('přehrávat se střihy / bez')}</td></tr>
    <tr><td>${T('časová osa: táhni')}</td><td>${T('vybrat úsek a vystřihnout ho (i bez řeči)')}</td></tr></table>
    <p class="dim">${T('Přepis běží přímo v počítači, nic se neposílá na internet. Původní soubor se nikdy nemění.')}</p>`, T('Zavřít'));
}
function init() {
  I18N.init();
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-a]'); if (b && !b.disabled) { act(b.dataset.a, b); return; }
    const vt = e.target.closest && e.target.closest('.rtabs [data-v]'); if (vt) { AI.stopSeq(); U.view = vt.dataset.v; render(); return; }
    const cx = e.target.closest && e.target.closest('[data-clipx]'); if (cx) { removeClip(+cx.dataset.clipx); return; }
    const cl = e.target.closest && e.target.closest('[data-clip]'); if (cl) { if (+cl.dataset.clip !== P.cur) selectClip(+cl.dataset.clip, true); return; }
    const g = e.target.closest && e.target.closest('[data-get]'); if (g) { if (!g.disabled) getModel(g.dataset.get); return; }   // tlačítko je uvnitř řádku modelu → musí být první
    const m = e.target.closest && e.target.closest('[data-m]'); if (m) { const md = U.models.find(x => x.id === m.dataset.m); if (md && md.have) { P.model = md.id; renderDoc(); } else if (md) toast(T('Tenhle model nejdřív stáhni (tlačítko vpravo).')); return; }
    const ts = e.target.closest && e.target.closest('.ts'); if (ts) { seek(+ts.dataset.t); return; }
    const w = e.target.closest && e.target.closest('.w'); if (w && getSelection().isCollapsed && !w.isContentEditable) { seek(P.words[+w.dataset.i].s - 0.05); }
  });
  document.addEventListener('dblclick', e => { const w = e.target.closest && e.target.closest('.w'); if (w) { e.preventDefault(); editWord(w); } });
  document.addEventListener('change', e => {
    const t = e.target, id = t.id;
    if (id === 'hideCut') { U.hideCut = t.checked; $('#doc').classList.toggle('hidecut', t.checked); }
    if (id === 'showLow') { U.showLow = t.checked; $('#doc').classList.toggle('showlow', t.checked); }
    if (id === 'fillWords') { P.opt.fillWords = t.checked; dirty(); renderDoc(); renderTools(); }
    if (id === 'pauseOn' || id === 'trim') { P.opt[id] = t.checked; afterEdit(); }
    if (id === 'pMax' || id === 'pKeep') { P.opt[id === 'pMax' ? 'pauseMax' : 'pauseKeep'] = Math.max(0, +t.value || 0); afterEdit(); }
  });
  document.addEventListener('input', e => { if (e.target.id === 'find') find(e.target.value); });
  document.addEventListener('keydown', e => {
    const tag = (e.target.tagName || ''), typing = /INPUT|SELECT|TEXTAREA/.test(tag) || e.target.isContentEditable, mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject(e.shiftKey); return; }
    if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); openFile(); return; }
    if (typing) return;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); const f = $('#find'); if (f) f.focus(); return; }
    if (!P.media) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && U.view === 'doc') { e.preventDefault(); if (U.tlSel && getSelection().isCollapsed) tlCut(true); else cutSel(); }
    else if (e.key === 'ArrowLeft') { const v = $('#vid'); if (v) seek(v.currentTime - 5); }
    else if (e.key === 'ArrowRight') { const v = $('#vid'); if (v) seek(v.currentTime + 5); }
    else if (e.key === 'p' || e.key === 'P') { const b = document.querySelector('[data-a=pcuts]'); if (b) act('pcuts', b); }
  });
  addEventListener('resize', () => drawTimeline());
  // posuvník mezi videem a textem
  document.addEventListener('pointerdown', e => {
    if (e.target.id !== 'split') return; const m = $('main'), r = m.getBoundingClientRect();
    const mv = ev => { const w = Math.max(320, Math.min(r.width - 360, ev.clientX - r.left)); m.style.gridTemplateColumns = `${w}px 6px minmax(0,1fr)`; };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); drawTimeline(); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  });
  bindTimeline();
  if (NATIVE) {
    st.onT(d => { if (!U.busy) return; Object.assign(U.busy, d); const p = $('#tprog'), t = $('#tpct'); if (p && d.phase === U.busy.phase && document.querySelector('.trbox h2')) { if (p) p.style.width = d.pct + '%'; if (t) t.textContent = d.pct + ' %'; const h = document.querySelector('.trbox h2'); if (h) h.textContent = '⏳ ' + (d.phase === 'audio' ? T('Připravuji zvuk…') : T('Přepisuji řeč…')); } else renderDoc(); });
    st.onP(p => { const i = $('#pxProg'); if (i) i.style.width = p + '%'; });
    st.onX(p => { const i = $('#xprog'); if (i) i.style.width = p + '%'; });
    st.onModel(d => { U.dl = d; const b = $('#get-' + d.id); if (b) { b.disabled = true; b.textContent = d.retry ? T('Navazuji…') + ' ' + d.pct + ' %' : d.pct + ' % · ' + d.mb + ' MB'; } });
    // automatické ukládání
    setInterval(() => { if (P.media && U.dirty) st.autosave(Object.assign(projData(), {file:P.file})); }, 10000);
  }
  AI.init();
  render();
  if (NATIVE) st.autoload().then(d => {
    const r = $('#resume'), m0 = d && (d.media || (d.clips && d.clips[0] && d.clips[0].media)); if (!m0 || !r || P.media) return;
    r.innerHTML = `<button data-a="resume">↺ ${T('Pokračovat:')} ${esc(m0.name)}${d.clips && d.clips.length > 1 ? ' + ' + (d.clips.length - 1) : ''}</button>`;
    r.querySelector('button').onclick = async () => {
      if (await loadProj(d, d.file)) dirty(true);
    };
  });
  else $('#app').insertAdjacentHTML('beforeend', `<p class="dim" style="position:fixed;bottom:8px;left:12px">${T('Ukázka v prohlížeči – přepis a export fungují jen v aplikaci.')}</p>`);
}
async function getModel(id) {
  const b = $('#get-' + id); if (b) { b.disabled = true; b.textContent = T('Připojuji…'); }
  const r = await st.modelGet(id);
  U.dl = null;
  if (!r.ok) alert(T('Stažení modelu selhalo:') + ' ' + r.error + '\n\n' + T('Zkontroluj internet a zkus to znovu – stahování naváže, kde skončilo.'));
  U.models = await st.models(); if (r.ok) { P.model = id; toast('✅ ' + T('Model stažený – funguje i bez internetu')); } renderDoc();
}
init();
