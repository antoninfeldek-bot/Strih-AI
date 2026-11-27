'use strict';
/* ================= ✨ AI střih =================
   Model (offline v počítači nebo Claude) dostane přepis rozdělený na fráze s ID a vrátí JSON:
   – opravu přepisu (podle kontextu), – shrnutí a klíčové momenty, – hrubý střih ze všech záběrů,
   – 3 varianty pro shortform (TikTok / Reels / Shorts) s hookem, popiskem a hashtagy.
   Střih = seznam kusů {klip, od, do}; dá se přeřadit, smazat, přehrát a exportovat (9:16, titulky po slovech, punch-in). */
const AI = (() => {
  const S = {backend:'local', model:'qwen7', key:'', remember:false, llms:[], server:false, busy:null, status:'', fixes:null, summary:null, inst:'', dur:45, platform:'TikTok / Reels / Shorts', editId:null, seq:null};
  const fmtT = x => { x = Math.max(0, x || 0); return Math.floor(x / 60) + ':' + String(Math.floor(x % 60)).padStart(2, '0'); };

  /* ---------- fráze s ID (kompaktní vstup pro model) ---------- */
  function phrases() {
    const out = [];
    P.clips.forEach((c, ci) => {
      let cur = null, k = 0;
      const flush = () => { if (cur && cur.ix.length) { cur.id = `${ci + 1}.${++k}`; cur.text = cur.ix.map(i => c.words[i].w).join(' '); cur.s = c.words[cur.ix[0]].s; cur.e = c.words[cur.ix[cur.ix.length - 1]].e; out.push(cur); } cur = null; };
      c.words.forEach((w, i) => {
        if (w.cut) return;
        const prev = cur && c.words[cur.ix[cur.ix.length - 1]];
        if (cur && (w.s - prev.e > 0.7 || cur.ix.length >= 14 || (/[.!?…]$/.test(prev.w) && cur.ix.length >= 3))) flush();
        if (!cur) cur = {ci, ix:[]};
        cur.ix.push(i);
      });
      flush();
    });
    return out;
  }
  const lines = (ph, short) => ph.map(p => `[${p.id} ${fmtT(p.s)}] ${short && p.text.length > short ? p.text.slice(0, short) + '…' : p.text}`).join('\n');
  const langName = () => ({cs:'Czech', sk:'Slovak', en:'English', de:'German', pl:'Polish'})[lang()] || 'the language of the transcript';
  const ctxChars = () => S.backend === 'claude' ? 400000 : (S.model === 'gemma9' ? 14000 : 30000);

  /* ---------- volání modelu ---------- */
  async function ask(system, user, maxTokens) {
    const r = await st.llm({backend:S.backend, model:S.model, key:S.key, system, user, maxTokens});
    if (!r.ok) throw new Error(r.error);
    return parseJSON(r.text);
  }
  function parseJSON(t) {
    t = String(t || '').replace(/^```(?:json)?/m, '').replace(/```\s*$/m, '');
    const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a < 0 || b < a) throw new Error(T('Model nevrátil čitelnou odpověď – zkus to znovu.'));
    try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { throw new Error(T('Model nevrátil čitelnou odpověď – zkus to znovu.')); }
  }
  const SYS = `You are a senior video editor and transcript proofreader working inside a text-based video editor. The transcript is split into phrases, each line is "[ID mm:ss] text". IDs look like "2.14" (clip 2, phrase 14). Always answer with ONE valid JSON object only, no prose, no markdown.`;

  async function run(kind, fn) {
    if (S.busy) return;
    if (!ready()) { toast(T('Nejdřív nastav AI – offline model nebo Claude.')); return; }
    S.busy = kind; S.status = ''; draw();
    try { await fn(); }
    catch (e) { if (e.message !== 'zrušeno') alert(T('AI:') + ' ' + e.message); }
    finally { S.busy = null; S.status = ''; draw(); }
  }
  const ready = () => S.backend === 'claude' ? !!S.key : (S.llms.find(m => m.id === S.model) || {}).have;

  /* ---------- 1) oprava přepisu ---------- */
  function fixTask(onlyCur) {
    run('fix', async () => {
      syncBack();
      let ph = phrases(); if (onlyCur) ph = ph.filter(p => p.ci === P.cur);
      if (!ph.length) throw new Error(T('Nejdřív přepiš řeč.'));
      const chunk = Math.max(20, Math.floor(ctxChars() / 2 / 70)), fixes = [];
      for (let i = 0; i < ph.length; i += chunk) {
        const part = ph.slice(i, i + chunk); S.status = `${T('Opravuji přepis')} ${Math.min(i + chunk, ph.length)} / ${ph.length}`; draw();
        const j = await ask(SYS, `Task: proofread this speech-recognition transcript (${langName()}). Fix misheard words using context (names, terms, homophones), grammar slips caused by recognition, punctuation and capitalization. Do NOT rephrase, shorten or translate. Keep filler sounds (ehm, hm) and repeated words exactly as they are. Keep roughly the same number of words per phrase.
Return {"fixes":[{"id":"1.3","text":"corrected phrase"}]} with ONLY the phrases you changed.

${lines(part)}`, 3500);
        for (const f of (j.fixes || [])) { const p = part.find(x => x.id === String(f.id)); if (p && f.text && f.text.trim() !== p.text) fixes.push({id:p.id, ci:p.ci, ix:p.ix, old:p.text, text:String(f.text).trim(), on:true}); }
      }
      S.fixes = fixes; if (!fixes.length) toast(T('AI nenašla v přepisu nic k opravě.'));
    });
  }
  // nový text fráze → slova (časy zůstanou; když se změní počet slov, rozdělí se úměrně)
  function applyFix(f) {
    const c = P.clips[f.ci]; const toks = f.text.split(/\s+/).filter(Boolean); const ws = f.ix.map(i => c.words[i]);
    if (!ws.length || !toks.length) return;
    if (toks.length === ws.length) { ws.forEach((w, k) => { w.w = toks[k]; w.p = 1; }); return; }
    const s = ws[0].s, e = ws[ws.length - 1].e, chars = toks.reduce((a, t) => a + t.length + 1, 0); let t = s;
    const nw = toks.map(tok => { const d = (e - s) * (tok.length + 1) / chars, w = {w:tok, sp:true, s:+t.toFixed(3), e:+(t + d * 0.9).toFixed(3), p:1, cut:false}; t += d; return w; });
    const first = f.ix[0], last = f.ix[f.ix.length - 1];
    c.words.splice(first, last - first + 1, ...nw.concat(c.words.slice(first, last + 1).filter((w, k) => w.cut && !f.ix.includes(first + k))));
  }
  function acceptFixes() {
    const list = (S.fixes || []).filter(f => f.on); if (!list.length) return;
    pushUndo();
    // od konce, ať se indexy neposunou
    list.sort((a, b) => a.ci - b.ci || b.ix[0] - a.ix[0]).forEach(applyFix);
    P.words = P.clips[P.cur].words; S.fixes = null; afterEdit(); toast('✅ ' + T('Opravy použity') + ': ' + list.length);
  }

  /* ---------- 2) shrnutí ---------- */
  function sumTask() {
    run('sum', async () => {
      syncBack(); const ph = phrases(); if (!ph.length) throw new Error(T('Nejdřív přepiš řeč.'));
      const j = await ask(SYS, `Task: understand this footage. Write in ${langName()}.
Return {"summary":"3-5 sentences","topics":["..."],"moments":[{"id":"1.4","why":"why it is a strong moment (quote-worthy, emotional, funny, key info)"}],"quotes":[{"id":"2.7","text":"best short quote"}]} with 5-10 moments.

${lines(ph, ctxChars() < 50000 ? 120 : 0)}`, 2000);
      S.summary = {summary:j.summary || '', topics:j.topics || [], moments:(j.moments || []).map(m => ({...m, p:ph.find(x => x.id === String(m.id))})).filter(m => m.p), quotes:(j.quotes || []).map(q => ({...q, p:ph.find(x => x.id === String(q.id))})).filter(q => q.p)};
    });
  }

  /* ---------- 3) hrubý střih a 4) varianty ---------- */
  function toPieces(list, ph, why) {
    const out = [];
    for (const r of list || []) {
      const a = ph.find(x => x.id === String(r.from || r.id)), b = ph.find(x => x.id === String(r.to || r.from || r.id)); if (!a) continue;
      const end = b && b.ci === a.ci && b.s >= a.s ? b : ph.filter(x => x.ci === a.ci && x.s >= a.s).slice(0, 1 + Math.max(0, ph.indexOf(b) - ph.indexOf(a))).pop() || a;
      const seq = ph.filter(x => x.ci === a.ci && x.s >= a.s && x.e <= end.e);
      out.push({id:uid(), ci:a.ci, s:Math.max(0, a.s - 0.08), e:end.e + 0.12, text:seq.map(x => x.text).join(' '), why:r.why || why || ''});
    }
    return out;
  }
  function roughTask() {
    run('rough', async () => {
      syncBack(); const ph = phrases(); if (!ph.length) throw new Error(T('Nejdřív přepiš řeč.'));
      const big = lines(ph).length > ctxChars();
      const j = await ask(SYS, `Task: build a ROUGH CUT from all clips. ${S.inst ? 'Director notes: ' + S.inst : ''}
Rules: put the best material in a logical, engaging order (you may reorder across clips); remove false starts, repeated takes (keep the best, usually the last complete one), off-topic chatter, "is it recording" talk and long hesitations; keep sentences complete. Each piece is a range of consecutive phrases from ONE clip.
Return {"title":"short title in ${langName()}","pieces":[{"from":"1.2","to":"1.9","why":"short reason in ${langName()}"}]}.

${lines(ph, big ? 90 : 0)}`, 3500);
      const pieces = toPieces(j.pieces, ph); if (!pieces.length) throw new Error(T('Model nevybral žádné kusy – zkus to znovu nebo jiný model.'));
      addEdit({name:'🎬 ' + (j.title || T('Hrubý střih')), kind:'rough', pieces, fmt:'orig', cap:'none', punch:false, hookOn:false, tight:true});
    });
  }
  function shortsTask() {
    run('short', async () => {
      syncBack(); const ph = phrases(); if (!ph.length) throw new Error(T('Nejdřív přepiš řeč.'));
      const big = lines(ph).length > ctxChars();
      const j = await ask(SYS, `Task: create 3 DIFFERENT short-form edits (${S.platform}), each about ${S.dur} seconds (±25 %). ${S.inst ? 'Creator notes: ' + S.inst : ''}
Each variant: starts with the strongest hook in the first 2 seconds, is self-contained and understandable without context, keeps momentum (no slow intros), ends on a strong line. Use different angles (e.g. 1: hook + key insight, 2: story / emotional, 3: punchy list or surprising fact). Pieces are ranges of consecutive phrases from ONE clip, in playback order; you may jump between clips.
Write texts in ${langName()}. Return {"variants":[{"name":"short name","angle":"one sentence","hook":"on-screen hook text, max 6 words","title":"video title","caption":"post caption, 1-2 sentences","hashtags":["#..."],"pieces":[{"from":"1.4","to":"1.6"}]}]}.

${lines(ph, big ? 90 : 0)}`, 3500);
      const vs = (j.variants || []).slice(0, 3); let n = 0;
      for (const v of vs) {
        const pieces = toPieces(v.pieces, ph); if (!pieces.length) continue; n++;
        addEdit({name:'📱 ' + (v.name || T('Varianta') + ' ' + n), kind:'short', angle:v.angle || '', hook:v.hook || '', title:v.title || '', caption:v.caption || '', hashtags:v.hashtags || [], pieces, fmt:'9:16', cap:'shorts', punch:true, hookOn:true, tight:true}, n > 1);
      }
      if (!n) throw new Error(T('Model nevybral žádné kusy – zkus to znovu nebo jiný model.'));
    });
  }
  function addEdit(e, silent) { e.id = uid(); e.cx = 0.5; P.edits.push(e); dirty(); if (!silent) { S.editId = e.id; U.view = 'edit'; render(); } else draw(); }

  /* ---------- střih → úseky k přehrání / exportu ---------- */
  function expand(ed) {
    const out = [];
    for (const p of ed.pieces) {
      const c = P.clips[p.ci]; if (!c) continue;
      if (!ed.tight || !c.words.length) { out.push({ci:p.ci, s:p.s, e:p.e, zoom:1}); continue; }
      // uvnitř kusu: vynechat vystřižená slova a zkrátit pauzy (jump cuts)
      const segs = EDIT.keep(c.words, c.cuts, {dur:c.media.duration, pad:0.05, pauseOn:true, pauseMax:0.45, pauseKeep:0.2, trim:true});
      for (const [a, b] of segs) { const s = Math.max(a, p.s), e = Math.min(b, p.e); if (e - s > 0.12) out.push({ci:p.ci, s, e, zoom:1}); }
    }
    if (ed.punch) { let z = false, last = null; for (const x of out) { if (last !== null) z = !z; x.zoom = z ? 1.14 : 1; last = x; } }
    return out;
  }
  const edDur = ed => expand(ed).reduce((a, x) => a + x.e - x.s, 0);
  function outWords(segs) {
    const out = []; let t = 0;
    for (const sg of segs) {
      const c = P.clips[sg.ci];
      for (const w of c.words) if (!w.cut && w.s >= sg.s - 0.05 && w.e <= sg.e + 0.05) out.push({w:w.w, s:t + Math.max(0, w.s - sg.s), e:t + Math.min(sg.e, w.e) - sg.s});
      t += sg.e - sg.s;
    }
    return out;
  }
  const curEdit = () => P.edits.find(e => e.id === S.editId);

  /* ---------- přehrávání střihu přes víc záběrů ---------- */
  function playSeq(ed, from) {
    const segs = expand(ed); if (!segs.length) return;
    syncBack(); S.seq = {segs, i:from || 0, ed}; startSeg();
  }
  function startSeg() {
    const q = S.seq, v = $('#vid'); if (!q || !v) return;
    const sg = q.segs[q.i]; if (!sg) { stopSeq(); return; }
    const c = P.clips[sg.ci], src = st.fileUrl(c.media.proxy || c.media.path);
    q.waiting = true;
    const go = () => { v.currentTime = sg.s; v.play().catch(() => {}); q.waiting = false; };
    if (v.currentSrc !== src && v.src !== src) { v.src = src; v.load(); v.addEventListener('loadedmetadata', go, {once:true}); } else go();
    $$('.piece').forEach(el => el.classList.toggle('playing', el.dataset.pi === String(pieceOf(sg))));
  }
  const pieceOf = sg => { const ed = S.seq && S.seq.ed; if (!ed) return -1; return ed.pieces.findIndex(p => p.ci === sg.ci && sg.s >= p.s - 0.01 && sg.e <= p.e + 0.01); };
  function stopSeq() {
    if (!S.seq) return; S.seq = null; const v = $('#vid'); if (v) v.pause();
    $$('.piece.playing').forEach(el => el.classList.remove('playing'));
    const c = P.clips[P.cur]; if (v && c) { v.src = st.fileUrl(c.media.proxy || c.media.path); v.load(); }
  }
  // volá se z přehrávače každý snímek; vrací true, když přehrávání řídí střih
  function tick(v) {
    const q = S.seq; if (!q) return false;
    if (q.waiting || v.paused) return true;
    const sg = q.segs[q.i];
    if (v.currentTime >= sg.e - 0.035) { q.i++; if (q.i >= q.segs.length) stopSeq(); else { const n = q.segs[q.i]; if (n.ci === sg.ci && Math.abs(n.s - v.currentTime) < 0.06) {} else startSeg(); } }
    const z = $('#vid'); if (z) z.style.transform = sg.zoom > 1 ? `scale(${sg.zoom})` : '';
    return true;
  }

  /* ---------- export ---------- */
  async function exportEdit(ed) {
    const segs = expand(ed); if (!segs.length) return;
    const used = [...new Set(segs.map(s => s.ci))], files = used.map(ci => P.clips[ci].media.path);
    const m0 = P.clips[used[0]].media, ow = m0.w || 1920, oh = m0.h || 1080;
    const [W, H] = ed.fmt === '9:16' ? [1080, 1920] : ed.fmt === '1:1' ? [1080, 1080] : ed.fmt === '4:5' ? [1080, 1350] : [Math.round(ow / 2) * 2 || 1920, Math.round(oh / 2) * 2 || 1080];
    const pieces = segs.map(s => ({in:used.indexOf(s.ci), s:s.s, e:s.e, zoom:s.zoom}));
    const ass = ed.cap !== 'none' || (ed.hookOn && ed.hook) ? EDIT.ass(ed.cap !== 'none' ? outWords(segs) : [], {W, H, style:ed.cap === 'none' ? 'classic' : ed.cap, hook:ed.hookOn && ed.hook ? {text:ed.hook, dur:3} : null}) : '';
    U.busy = {kind:'x', pct:0}; showBusy();
    const r = await st.exportEdit({files, pieces, W, H, fit:ed.fit || 'fill', cx:ed.cx, ass, quality:'std', name:(P.clips[used[0]].media.name.replace(/\.[^.]+$/, '') + '-' + ed.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim()).slice(0, 80)});
    U.busy = null; showBusy();
    if (r.canceled) return; if (!r.ok) { if (r.error !== 'zrušeno') alert(T('Export selhal:') + ' ' + r.error); return; }
    const d = await dialogBox('✅ ' + T('Hotovo'), `<p>${esc(r.out)}</p>`, T('Ukázat ve složce')); if (d) st.show(r.out);
  }

  /* ---------- vykreslení: panel AI ---------- */
  function panel() {
    const el = $('#aiPanel'); if (!el) return;
    const ph = P.clips.some(c => c.words.length), untr = P.clips.filter(c => !c.words.length).length;
    el.innerHTML = `<div class="aiw">
      <div class="card"><h3>🧠 ${T('AI model')}</h3>
        <div class="row"><label class="chk"><input type="radio" name="aib" value="local" ${S.backend === 'local' ? 'checked' : ''}> 💻 ${T('Offline v počítači')}</label><label class="chk"><input type="radio" name="aib" value="claude" ${S.backend === 'claude' ? 'checked' : ''}> ☁️ Claude (${T('internet')})</label></div>
        ${S.backend === 'local' ? `<div class="models">${S.llms.map(m => `<div class="model ${m.id === S.model ? 'sel' : ''}" data-llm="${m.id}"><span class="n">${T(m.name)} <span class="dim">· ${(m.size / 1000).toFixed(1)} GB</span></span>${m.have ? '✓' : `<button data-llmget="${m.id}" id="lg-${m.id}">⬇ ${T('Stáhnout')}</button>`}</div>`).join('')}</div>
          <p class="dim">${S.server ? T('Běží přímo v počítači, nic se neposílá na internet. Model se stáhne jednou. Na Macu s čipem M je rychlý, na starších počítačích to chvíli trvá.') : T('V téhle verzi chybí offline AI – použij Claude.')}</p>`
        : `<label>${T('API klíč (console.anthropic.com → API Keys)')}<input type="password" id="aiKey" value="${esc(S.key)}" placeholder="sk-ant-…"></label>
          <label class="chk"><input type="checkbox" id="aiRem" ${S.remember ? 'checked' : ''}> ${T('Pamatovat klíč v tomhle počítači (šifrovaně)')}</label>
          <p class="dim">${T('Nejpřesnější, hlavně na opravy češtiny. Platí se podle použití u Anthropic (oprava hodinového přepisu stojí řádově jednotky korun). Přepis se posílá na internet.')}</p>`}
      </div>
      ${untr ? `<div class="card warnc">⚠ ${T('Nepřepsané záběry:')} ${untr} <button data-a="trall">▶ ${T('Přepsat všechny')}</button></div>` : ''}
      <div class="card"><h3>✨ ${T('Co má AI udělat')}</h3>
        <label>${T('Poznámky pro AI (nepovinné)')}<textarea id="aiInst" rows="2" placeholder="${T('Např.: video je o natáčení na mobil, vynech část o počasí, cílovka studenti…')}">${esc(S.inst)}</textarea></label>
        <div class="tasks">
          <button class="task" data-ai="fix" ${ph ? '' : 'disabled'}><b>✍️ ${T('Opravit přepis')}</b><small>${T('podle kontextu – překlepy, jména, interpunkce')}</small></button>
          <button class="task" data-ai="sum" ${ph ? '' : 'disabled'}><b>🧠 ${T('Pochopit obsah')}</b><small>${T('shrnutí, témata, nejsilnější momenty')}</small></button>
          <button class="task" data-ai="rough" ${ph ? '' : 'disabled'}><b>🎬 ${T('Hrubý střih')}</b><small>${T('ze všech záběrů – pořadí, nejlepší pokusy, bez vaty')}</small></button>
          <button class="task" data-ai="short" ${ph ? '' : 'disabled'}><b>📱 ${T('3 varianty shortformu')}</b><small><select id="aiDur">${[15, 30, 45, 60, 90].map(d => `<option value="${d}" ${+S.dur === d ? 'selected' : ''}>${d} s</option>`).join('')}</select> · ${T('hook, titulky, 9:16')}</small></button>
        </div>
        ${S.busy ? `<div class="aibusy"><span class="spin"></span> <span id="aiStatus">${esc(S.status || T('AI přemýšlí…'))}</span> <button data-ai="cancel">${T('Zrušit')}</button></div>` : ''}
      </div>
      ${fixesHtml()}${sumHtml()}
      <div class="card"><h3>🎬 ${T('Střihy a varianty')}</h3>${P.edits.length ? P.edits.map(e => `<div class="edrow"><span class="n">${esc(e.name)}</span><span class="dim">${fmtT(edDur(e))} · ${e.pieces.length} ${T('kusů')}</span><button data-ed="${e.id}">${T('Otevřít')}</button><button class="ghost" data-eddel="${e.id}">✕</button></div>`).join('') : `<p class="dim">${T('Zatím žádné – nech AI udělat hrubý střih nebo varianty.')}</p>`}</div>
    </div>`;
  }
  function fixesHtml() {
    if (!S.fixes || !S.fixes.length) return '';
    return `<div class="card"><h3>✍️ ${T('Návrhy oprav')} (${S.fixes.length})</h3><div class="fixes">${S.fixes.map((f, i) => `<label class="fix"><input type="checkbox" data-fix="${i}" ${f.on ? 'checked' : ''}><span><span class="old">${esc(f.old)}</span><span class="new">${esc(f.text)}</span></span></label>`).join('')}</div>
      <div class="row"><button class="pri" data-ai="acceptfix">✓ ${T('Použít vybrané')}</button><button data-ai="dropfix">${T('Zahodit')}</button></div></div>`;
  }
  function sumHtml() {
    const s = S.summary; if (!s) return '';
    return `<div class="card"><h3>🧠 ${T('Obsah')}</h3><p>${esc(s.summary)}</p>${s.topics.length ? `<p class="dim">${s.topics.map(esc).join(' · ')}</p>` : ''}
      ${s.moments.length ? `<b>${T('Nejsilnější momenty')}</b><ul class="moms">${s.moments.map(m => `<li data-mom="${m.p.ci}:${m.p.s}"><span class="dim">${P.clips[m.p.ci] ? esc(P.clips[m.p.ci].media.name) + ' ' : ''}${fmtT(m.p.s)}</span> ${esc(m.p.text.slice(0, 120))}<br><small class="dim">${esc(m.why || '')}</small></li>`).join('')}</ul>` : ''}</div>`;
  }

  /* ---------- vykreslení: editor střihu ---------- */
  function editView() {
    const el = $('#editView'); if (!el) return; const ed = curEdit();
    if (!ed) { U.view = 'ai'; render(); return; }
    const dur = edDur(ed);
    el.innerHTML = `<div class="edhead"><button class="ghost" data-ai="back">← ${T('Zpět')}</button><input id="edName" value="${esc(ed.name)}"><span class="dim">${fmtT(dur)} · ${ed.pieces.length} ${T('kusů')}</span>
        <span class="sp"></span><button class="pri" data-ai="playall">${S.seq ? '■ ' + T('Stop') : '▶ ' + T('Přehrát střih')}</button><button class="pri" data-ai="export">⬇ ${T('Exportovat video')}</button></div>
      ${ed.kind === 'short' ? `<div class="card meta">${ed.angle ? `<p class="dim">${esc(ed.angle)}</p>` : ''}
        <label>Hook<input id="edHook" value="${esc(ed.hook || '')}"></label>
        <label>${T('Název')}<input id="edTitle" value="${esc(ed.title || '')}"></label>
        <label>${T('Popisek')}<textarea id="edCap" rows="2">${esc((ed.caption || '') + (ed.hashtags && ed.hashtags.length ? '\n' + ed.hashtags.join(' ') : ''))}</textarea></label>
        <button data-ai="copycap">📋 ${T('Zkopírovat popisek')}</button></div>` : ''}
      <div class="card fx"><h3>🎨 ${T('Úprava videa')}</h3><div class="fxg">
        <label>${T('Formát')}<select data-edo="fmt"><option value="orig">${T('Původní')}</option><option value="9:16">9:16 (TikTok, Reels, Shorts)</option><option value="1:1">1:1</option><option value="4:5">4:5 (Instagram)</option></select></label>
        <label>${T('Titulky do obrazu')}<select data-edo="cap"><option value="none">${T('Žádné')}</option><option value="classic">${T('Klasické')}</option><option value="karaoke">${T('Po slovech (zvýraznění)')}</option><option value="shorts">${T('Velké shorts (1–3 slova)')}</option></select></label>
        ${ed.fmt !== 'orig' ? `<label>${T('Pozice ořezu')}<input type="range" data-edo="cx" min="0" max="1" step="0.05" value="${ed.cx}"></label>` : ''}
        <label class="chk"><input type="checkbox" data-edo="punch" ${ed.punch ? 'checked' : ''}> ${T('Přiblížení na střídačku (punch-in)')}</label>
        <label class="chk"><input type="checkbox" data-edo="tight" ${ed.tight ? 'checked' : ''}> ${T('Vyhodit pauzy uvnitř kusů (jump cuts)')}</label>
        <label class="chk"><input type="checkbox" data-edo="hookOn" ${ed.hookOn ? 'checked' : ''}> ${T('Hook nahoře první 3 s')}</label>
      </div></div>
      <div class="pieces">${ed.pieces.map((p, i) => `<div class="piece" data-pi="${i}"><span class="num">${i + 1}</span><div class="pt"><div class="dim">${P.clips[p.ci] ? esc(P.clips[p.ci].media.name) : '?'} · ${fmtT(p.s)}–${fmtT(p.e)} · ${(p.e - p.s).toFixed(1)} s</div><div>${esc(p.text)}</div>${p.why ? `<small class="dim">💡 ${esc(p.why)}</small>` : ''}</div>
        <div class="pb"><button class="ghost" data-pp="${i}" title="${T('Přehrát odsud')}">▶</button><button class="ghost" data-pu="${i}" ${i ? '' : 'disabled'}>↑</button><button class="ghost" data-pd="${i}" ${i < ed.pieces.length - 1 ? '' : 'disabled'}>↓</button><button class="ghost" data-px="${i}">✕</button></div></div>`).join('')}</div>`;
    el.querySelectorAll('[data-edo]').forEach(i => { const k = i.dataset.edo; if (i.type === 'checkbox') i.checked = !!ed[k]; else i.value = ed[k]; });
  }
  function draw() { if (U.view === 'ai') panel(); if (U.view === 'edit') editView(); }

  /* ---------- události ---------- */
  function init() {
    if (!NATIVE) return;
    st.llms().then(r => { S.server = r.server; S.llms = r.list; if (!S.llms.find(m => m.id === S.model && m.have)) { const h = S.llms.find(m => m.have); if (h) S.model = h.id; } draw(); });
    st.keyGet().then(k => { if (k) { S.key = k; S.remember = true; if (!S.llms.some(m => m.have)) S.backend = 'claude'; draw(); } });
    st.onLlmGet(d => { const b = $('#lg-' + d.id); if (b) { b.disabled = true; b.textContent = d.retry ? T('Navazuji…') : d.pct + ' % · ' + (d.mb / 1000).toFixed(1) + ' GB'; } });
    st.onLlm(d => { S.status = d.phase === 'load' ? T('Načítám AI model do paměti…') + ' ' + d.s + ' s' : d.phase === 'gen' ? T('AI píše odpověď…') + ' ' + d.tokens + ' ' + T('tokenů') : d.phase === 'cloud' ? T('Claude přemýšlí…') : ''; const s = $('#aiStatus'); if (s) s.textContent = S.status; });
    document.addEventListener('click', async e => {
      const t = e.target.closest && e.target.closest('[data-ai],[data-llm],[data-llmget],[data-ed],[data-eddel],[data-pp],[data-pu],[data-pd],[data-px],[data-mom]'); if (!t || t.disabled) return;
      const d = t.dataset;
      if (d.llmget) { t.disabled = true; const r = await st.llmGet(d.llmget); if (!r.ok) alert(T('Stažení modelu selhalo:') + ' ' + r.error); const x = await st.llms(); S.llms = x.list; if (r.ok) S.model = d.llmget; draw(); return; }
      if (d.llm) { const m = S.llms.find(x => x.id === d.llm); if (m && m.have) { S.model = m.id; draw(); } else toast(T('Tenhle model nejdřív stáhni (tlačítko vpravo).')); return; }
      if (d.mom) { const [ci, s] = d.mom.split(':'); selectClip(+ci); setTimeout(() => seek(+s), 300); return; }
      if (d.ed) { S.editId = d.ed; U.view = 'edit'; render(); return; }
      if (d.eddel) { if (!confirm(T('Smazat tenhle střih?'))) return; P.edits = P.edits.filter(x => x.id !== d.eddel); dirty(); draw(); return; }
      const ed = curEdit();
      if (d.pp != null && ed) { playSeq(ed, expand(ed).findIndex(sg => { const p = ed.pieces[+d.pp]; return sg.ci === p.ci && sg.s >= p.s - 0.01; })); return; }
      if (d.pu != null && ed) { const i = +d.pu; [ed.pieces[i - 1], ed.pieces[i]] = [ed.pieces[i], ed.pieces[i - 1]]; dirty(); editView(); return; }
      if (d.pd != null && ed) { const i = +d.pd; [ed.pieces[i + 1], ed.pieces[i]] = [ed.pieces[i], ed.pieces[i + 1]]; dirty(); editView(); return; }
      if (d.px != null && ed) { ed.pieces.splice(+d.px, 1); dirty(); editView(); return; }
      switch (d.ai) {
        case 'fix': return fixTask(false);
        case 'sum': return sumTask();
        case 'rough': return roughTask();
        case 'short': return shortsTask();
        case 'cancel': return st.llmCancel();
        case 'acceptfix': return acceptFixes();
        case 'dropfix': S.fixes = null; return draw();
        case 'back': stopSeq(); U.view = 'ai'; return render();
        case 'playall': if (S.seq) stopSeq(); else playSeq(ed, 0); return editView();
        case 'export': stopSeq(); return exportEdit(ed);
        case 'copycap': navigator.clipboard.writeText([ed.title, $('#edCap').value].filter(Boolean).join('\n\n')).then(() => toast(T('Zkopírováno'))); return;
      }
    });
    document.addEventListener('change', e => {
      const t = e.target;
      if (t.name === 'aib') { S.backend = t.value; draw(); }
      if (t.id === 'aiKey') { S.key = t.value.trim(); if (S.remember) st.keySet(S.key); draw(); }
      if (t.id === 'aiRem') { S.remember = t.checked; st.keySet(t.checked ? S.key : ''); }
      if (t.id === 'aiDur') S.dur = +t.value;
      if (t.id === 'aiInst') S.inst = t.value;
      if (t.dataset && t.dataset.fix != null && S.fixes) S.fixes[+t.dataset.fix].on = t.checked;
      const ed = curEdit(); if (!ed) return;
      if (t.dataset && t.dataset.edo) { const k = t.dataset.edo; ed[k] = t.type === 'checkbox' ? t.checked : t.type === 'range' ? +t.value : t.value; dirty(); editView(); }
      if (t.id === 'edName') { ed.name = t.value; dirty(); }
      if (t.id === 'edHook') { ed.hook = t.value; dirty(); }
      if (t.id === 'edTitle') { ed.title = t.value; dirty(); }
      if (t.id === 'edCap') { const parts = t.value.split('\n'); ed.hashtags = (t.value.match(/#[\p{L}\p{N}_]+/gu) || []); ed.caption = parts.filter(l => !/^\s*#/.test(l)).join('\n').trim(); dirty(); }
    });
    document.addEventListener('input', e => { if (e.target.id === 'aiInst') S.inst = e.target.value; });
  }
  return {init, panel, editView, tick, stopSeq, S, expand, outWords, phrases, parseJSON, toPieces, applyFix, draw};
})();
