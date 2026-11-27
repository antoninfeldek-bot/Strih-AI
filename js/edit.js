'use strict';
/* ================= Logika střihu (bez okna – dá se testovat samostatně) =================
   Slovo: {w, sp, s, e, p, cut}. Ručně vystřižené úseky: [[s, e], …].
   Z toho se počítají úseky, které zůstanou (keep), a převod času zdroj → výsledek. */
const EDIT = (() => {
  const FILL = {
    cs: {snd:['ehm', 'ehmm', 'hm', 'hmm', 'hmmm', 'eh', 'ee', 'eee', 'eeh', 'ehh', 'éé', 'ééé', 'mhm', 'mm', 'mmm', 'aa', 'aaa', 'áá', 'ááá', 'öö', 'uh', 'um'],
      word:['jakoby', 'prostě', 'vlastně', 'jako', 'takže', 'jaksi', 'tak nějak']},
    sk: {snd:['ehm', 'hm', 'hmm', 'eh', 'ee', 'eee', 'mhm', 'mm', 'aa', 'ááá'], word:['akože', 'proste', 'vlastne', 'jako', 'takže']},
    en: {snd:['um', 'umm', 'uh', 'uhh', 'uhm', 'erm', 'er', 'ah', 'ahh', 'hmm', 'hm', 'mm', 'mhm', 'eh'], word:['like', 'basically', 'actually', 'literally', 'you know', 'i mean', 'so']},
    de: {snd:['äh', 'ähm', 'öh', 'hm', 'hmm', 'mhm', 'eh'], word:['halt', 'eigentlich', 'sozusagen', 'quasi']},
  };
  const norm = w => String(w || '').toLowerCase().replace(/[.,!?;:…"„“”'()\-–—]/g, '').trim();
  const fillers = lang => { const f = FILL[lang] || FILL.cs; const all = FILL[lang] ? f : {snd:[...new Set([...FILL.cs.snd, ...FILL.en.snd])], word:[]}; return all; };

  // nalezení vaty: zvuky vždy, slovní vata jen když je to zapnuté
  function findFillers(words, lang, withWords) {
    const f = fillers(lang), out = [];
    for (let i = 0; i < words.length; i++) {
      const n = norm(words[i].w); if (!n) continue;
      if (f.snd.includes(n) || /^(e+h*m*|h+m+|m+h*m+|a{2,}|á+|é+)$/.test(n)) { out.push(i); continue; }
      if (withWords) {
        if (f.word.includes(n)) { out.push(i); continue; }
        const two = i + 1 < words.length ? n + ' ' + norm(words[i + 1].w) : '';
        if (two && f.word.includes(two)) { out.push(i, i + 1); i++; }
      }
    }
    return out;
  }
  // opakování: „já já“, „to je to je“ (1–3 slova za sebou) – vystřihne se první výskyt
  function findRepeats(words) {
    const out = new Set(), N = words.map(w => norm(w.w));
    for (let n = 3; n >= 1; n--) {
      for (let i = 0; i + 2 * n <= words.length; i++) {
        let same = true;
        for (let k = 0; k < n; k++) if (!N[i + k] || N[i + k] !== N[i + n + k] || words[i + k].cut || words[i + n + k].cut) { same = false; break; }
        if (!same) continue;
        if (words[i + n].s - words[i + n - 1].e > 1.5) continue;   // dlouhá pauza = asi záměr
        for (let k = 0; k < n; k++) out.add(i + k);
        i += n - 1;
      }
    }
    return [...out].sort((a, b) => a - b);
  }

  /* ---------- úseky, které zůstanou ---------- */
  // opt: {dur, pad, pauseOn, pauseMax, pauseKeep, trim}
  function keep(words, cuts, opt) {
    const dur = opt.dur || (words.length ? words[words.length - 1].e + 1 : 0), pad = opt.pad == null ? 0.05 : opt.pad;
    let segs = [];
    if (!words.length) segs = [[0, dur]];
    else {
      const first = words.findIndex(w => !w.cut);
      if (first < 0) return [];
      let cur = null;
      const startOf = i => Math.max(0, words[i].s - pad), endOf = i => Math.min(dur, words[i].e + pad);
      let last = -1;
      for (let i = 0; i < words.length; i++) {
        if (words[i].cut) continue;
        if (!cur) cur = [opt.trim || i > 0 ? startOf(i) : 0, endOf(i)];
        else if (last === i - 1) {
          // sousední slova: mezera zůstane, jen dlouhou pauzu zkrátit
          const gap = words[i].s - words[last].e;
          if (opt.pauseOn && gap > opt.pauseMax) {
            const half = opt.pauseKeep / 2;
            cur[1] = Math.min(words[last].e + half, words[i].s); segs.push(cur);
            cur = [Math.max(words[i].s - half, cur[1]), endOf(i)];
          } else cur[1] = endOf(i);
        } else {
          // mezi nimi bylo vystřižené slovo → skok
          cur[1] = Math.min(cur[1], endOf(last)); segs.push(cur);
          cur = [startOf(i), endOf(i)];
        }
        last = i;
      }
      if (cur) { cur[1] = opt.trim ? endOf(last) : (words.slice(last + 1).some(w => w.cut) ? endOf(last) : dur); segs.push(cur); }
    }
    // ručně vystřižené úseky odečíst
    for (const [a, b] of cuts || []) {
      const out = [];
      for (const [s, e] of segs) {
        if (b <= s || a >= e) { out.push([s, e]); continue; }
        if (a > s) out.push([s, a]);
        if (b < e) out.push([b, e]);
      }
      segs = out;
    }
    // sloučit, vyhodit nesmyslně krátké
    segs.sort((x, y) => x[0] - y[0]);
    const m = [];
    for (const sg of segs) {
      if (sg[1] - sg[0] < 0.03) continue;
      const p = m[m.length - 1];
      if (p && sg[0] <= p[1] + 0.01) p[1] = Math.max(p[1], sg[1]); else m.push([+sg[0].toFixed(3), +sg[1].toFixed(3)]);
    }
    return m;
  }
  const total = segs => segs.reduce((a, [s, e]) => a + e - s, 0);
  // čas ve zdroji → čas ve výsledku (null = vystřiženo)
  function mapper(segs) {
    const acc = []; let t = 0; for (const [s, e] of segs) { acc.push(t); t += e - s; }
    return x => { for (let i = 0; i < segs.length; i++) { const [s, e] = segs[i]; if (x < s) return null; if (x <= e) return acc[i] + (x - s); } return null; };
  }
  // kam skočit při přehrávání se střihy
  function nextPlay(segs, t) {
    for (const [s, e] of segs) { if (t < s - 0.001) return s; if (t < e) return null; }
    return -1;   // konec
  }

  /* ---------- titulky a přepis ---------- */
  const p2 = n => String(Math.floor(n)).padStart(2, '0');
  const srtT = x => { x = Math.max(0, x); const ms = Math.round((x % 1) * 1000); return `${p2(x / 3600)}:${p2(x / 60 % 60)}:${p2(x % 60)},${String(ms).padStart(3, '0')}`; };
  function cues(words, segs, edited, maxChars, maxDur) {
    const map = edited ? mapper(segs) : x => x, out = []; let cur = null;
    maxChars = maxChars || 42; maxDur = maxDur || 5;
    for (const w of words) {
      if (edited && w.cut) continue;
      const s = map(w.s), e = map(w.e) ?? (s != null ? s + (w.e - w.s) : null); if (s == null) continue;
      const txt = w.w;
      if (cur && (cur.text.length + 1 + txt.length > maxChars || e - cur.s > maxDur || s - cur.e > 1.2)) { out.push(cur); cur = null; }
      if (!cur) cur = {s, e, text:txt}; else { cur.text += (w.sp === false ? '' : ' ') + txt; cur.e = e; }
      if (/[.!?…]$/.test(txt) && cur.text.length > maxChars * 0.5) { out.push(cur); cur = null; }
    }
    if (cur) out.push(cur);
    for (let i = 0; i < out.length - 1; i++) if (out[i].e > out[i + 1].s) out[i].e = out[i + 1].s;
    return out;
  }
  function srt(words, segs, edited) {
    return cues(words, segs, edited).map((c, i) => `${i + 1}\n${srtT(c.s)} --> ${srtT(Math.max(c.e, c.s + 0.3))}\n${c.text}\n`).join('\n');
  }
  function vtt(words, segs, edited) {
    return 'WEBVTT\n\n' + cues(words, segs, edited).map(c => `${srtT(c.s).replace(',', '.')} --> ${srtT(Math.max(c.e, c.s + 0.3)).replace(',', '.')}\n${c.text}\n`).join('\n');
  }
  function text(words, edited, stamps) {
    let out = '', line = '', lastE = -9, mark = 0;
    const flush = () => { if (line.trim()) out += (stamps ? '[' + p2(mark / 60) + ':' + p2(mark % 60) + '] ' : '') + line.trim() + '\n\n'; line = ''; };
    for (const w of words) {
      if (edited && w.cut) continue;
      if (w.s - lastE > 2 || (/[.!?]$/.test(line.trim()) && w.s - lastE > 0.9)) { flush(); mark = w.s; }
      line += (w.sp === false ? '' : ' ') + w.w; lastE = w.e;
    }
    flush(); return out.trim() + '\n';
  }
  // EDL (CMX 3600) – v Premiere / DaVinci se připojí ke zdrojovému souboru
  function edl(segs, name, fps) {
    fps = Math.round(fps) || 25;
    const tc = x => { const f = Math.round(x * fps); return `${p2(f / fps / 3600)}:${p2(f / fps / 60 % 60)}:${p2(f / fps % 60)}:${p2(f % fps)}`; };
    let out = `TITLE: ${name.replace(/\.[^.]+$/, '')} – Strih AI\nFCM: NON-DROP FRAME\n\n`, rec = 3600;
    segs.forEach(([s, e], i) => {
      out += `${String(i + 1).padStart(3, '0')}  AX       AA/V  C        ${tc(s)} ${tc(e)} ${tc(rec)} ${tc(rec + e - s)}\n* FROM CLIP NAME: ${name}\n\n`;
      rec += e - s;
    });
    return out;
  }
  /* ---------- titulky do obrazu (ASS pro FFmpeg/libass) ----------
     words: [{w, s, e}] v čase výsledku; style: classic | karaoke | shorts; hook: {text, dur} */
  function ass(words, opt) {
    const W = opt.W, H = opt.H, vert = H > W, st = opt.style || 'classic';
    const t = x => { x = Math.max(0, x); const cs = Math.round(x * 100); return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; };
    const clean = x => String(x).replace(/[{}]/g, '').replace(/\n/g, ' ');
    const base = Math.min(W, H);
    const fsClassic = Math.round(base * (vert ? 0.062 : 0.05)), fsShort = Math.round(base * (vert ? 0.115 : 0.085)), fsHook = Math.round(base * (vert ? 0.072 : 0.06));
    let out = `[Script Info]\nScriptType: v4.00+\nPlayResX: ${W}\nPlayResY: ${H}\nScaledBorderAndShadow: yes\nWrapStyle: 0\n\n[V4+ Styles]\n`
      + 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n'
      + `Style: Sub,Montserrat,${fsClassic},&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(fsClassic / 14))},1,2,${Math.round(W * 0.07)},${Math.round(W * 0.07)},${Math.round(H * (vert ? 0.2 : 0.08))},1\n`
      + `Style: Short,Anton,${fsShort},&H00FFFFFF,&H0000FFFF,&H00000000,&H90000000,0,0,0,0,100,100,1,0,1,${Math.max(3, Math.round(fsShort / 12))},2,5,${Math.round(W * 0.06)},${Math.round(W * 0.06)},0,1\n`
      + `Style: Hook,Anton,${fsHook},&H00FFFFFF,&H0000FFFF,&H00000000,&HB0000000,0,0,0,0,100,100,1,0,3,${Math.round(fsHook / 4)},0,8,${Math.round(W * 0.08)},${Math.round(W * 0.08)},${Math.round(H * 0.12)},1\n`
      + '\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';
    const ev = (a, b, style, txt, y) => { out += `Dialogue: 0,${t(a)},${t(b)},${style},,0,0,0,,${y || ''}${txt}\n`; };
    if (opt.hook && opt.hook.text) ev(0, opt.hook.dur || 3, 'Hook', '{\\fad(150,250)}' + clean(opt.hook.text).toUpperCase());
    const W2 = words.filter(w => w.w && w.e > w.s);
    if (st === 'classic') {
      const max = vert ? 30 : 42; let cur = null;
      const flush = () => { if (cur) ev(cur.s, cur.e, 'Sub', clean(cur.text)); cur = null; };
      for (const w of W2) {
        if (cur && (cur.text.length + w.w.length + 1 > max || w.s - cur.e > 1 || w.e - cur.s > 4.5)) flush();
        if (!cur) cur = {s:w.s, e:w.e, text:w.w}; else { cur.text += ' ' + w.w; cur.e = w.e; }
        if (/[.!?…]$/.test(w.w) && cur.text.length > max * 0.4) flush();
      }
      flush();
    } else {
      // skupiny slov: karaoke až 5 slov / shorts 1–3 slova; právě řečené slovo žlutě
      const maxW = st === 'shorts' ? 3 : 5, maxC = st === 'shorts' ? 18 : (vert ? 28 : 38), groups = []; let g = [];
      for (const w of W2) {
        const len = g.reduce((a, x) => a + x.w.length + 1, 0);
        if (g.length && (g.length >= maxW || len + w.w.length > maxC || w.s - g[g.length - 1].e > 0.7)) { groups.push(g); g = []; }
        g.push(w); if (/[.!?…,]$/.test(w.w) && g.length >= 2) { groups.push(g); g = []; }
      }
      if (g.length) groups.push(g);
      for (const gr of groups) {
        const end = gr[gr.length - 1].e + 0.15;
        gr.forEach((w, i) => {
          const a = i ? w.s : gr[0].s, b = i < gr.length - 1 ? gr[i + 1].s : end;
          const txt = gr.map((x, k) => { const tx = clean(st === 'shorts' ? x.w.toUpperCase() : x.w); return k === i ? `{\\c&H0000FFFF&}${tx}{\\c&H00FFFFFF&}` : tx; }).join(' ');
          const pop = st === 'shorts' && i === 0 ? '{\\fscx85\\fscy85\\t(0,90,\\fscx108\\fscy108)\\t(90,160,\\fscx100\\fscy100)}' : '';
          ev(a, Math.max(b, a + 0.05), st === 'shorts' ? 'Short' : 'Sub', pop + txt, st === 'shorts' ? `{\\pos(${Math.round(W / 2)},${Math.round(H * (vert ? 0.66 : 0.78))})}` : '');
        });
      }
    }
    return out;
  }
  return {findFillers, findRepeats, keep, total, mapper, nextPlay, srt, vtt, text, edl, cues, norm, FILL, ass};
})();
if (typeof module !== 'undefined') module.exports = EDIT;
