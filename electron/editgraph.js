// Export střihu z víc záběrů: kusy za sebou, společný formát (např. 9:16), přiblížení (punch-in), titulky (ASS)
// inputs: [{hasV, hasA}], pieces: [{in, s, e, zoom}], W, H, fit: 'fill' | 'fit', cx: 0..1 (vodorovná pozice ořezu), ass: true/false
module.exports = function buildEditGraph({ inputs, pieces, W, H, fit, cx, ass, fps }) {
  fps = fps || 30; cx = cx == null ? 0.5 : Math.max(0, Math.min(1, cx));
  const F = 0.01; let g = '', cat = '';
  pieces.forEach((p, i) => {
    const inp = inputs[p.in], d = Math.max(0.05, p.e - p.s), z = p.zoom && p.zoom > 1 ? p.zoom : 1;
    if (inp.hasV) {
      const zc = z > 1 ? `crop=floor(iw/${z}/2)*2:floor(ih/${z}/2)*2:(iw-iw/${z})*${cx}:(ih-ih/${z})/2,` : '';
      const sc = fit === 'fit'
        ? `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2`
        : `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}:(iw-${W})*${cx}:(ih-${H})/2`;
      g += `[${p.in}:v]trim=start=${p.s.toFixed(3)}:end=${p.e.toFixed(3)},setpts=PTS-STARTPTS,fps=${fps},${zc}${sc},setsar=1,format=yuv420p[v${i}];`;
    } else g += `color=c=black:s=${W}x${H}:r=${fps}:d=${d.toFixed(3)},format=yuv420p[v${i}];`;
    if (inp.hasA) g += `[${p.in}:a]atrim=start=${p.s.toFixed(3)}:end=${p.e.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,afade=t=in:d=${F},afade=t=out:st=${Math.max(0, d - F).toFixed(3)}:d=${F}[a${i}];`;
    else g += `anullsrc=r=48000:cl=stereo,atrim=0:${d.toFixed(3)},asetpts=PTS-STARTPTS[a${i}];`;
    cat += `[v${i}][a${i}]`;
  });
  g += `${cat}concat=n=${pieces.length}:v=1:a=1${ass ? '[vc]' : '[v]'}[a]`;
  if (ass) g += `;[vc]subtitles=filename=edit.ass:fontsdir=fonts[v]`;
  return g;
};
