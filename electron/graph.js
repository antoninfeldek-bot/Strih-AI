// Sestavení filtru FFmpegu pro export: úseky, které zůstanou, za sebou + jemné prolnutí zvuku na střihu
module.exports = function buildGraph(segs, hasV, hasA, scale) {
  const F = 0.008;   // 8 ms – žádné lupnutí
  let g = '', cat = '';
  segs.forEach(([s, t], i) => {
    const d = Math.max(0.02, t - s);
    if (hasV) g += `[0:v]trim=start=${s.toFixed(3)}:end=${t.toFixed(3)},setpts=PTS-STARTPTS[v${i}];`;
    if (hasA) g += `[0:a]atrim=start=${s.toFixed(3)}:end=${t.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=${F},afade=t=out:st=${Math.max(0, d - F).toFixed(3)}:d=${F}[a${i}];`;
    cat += (hasV ? `[v${i}]` : '') + (hasA ? `[a${i}]` : '');
  });
  const vOut = hasV ? (scale ? '[vc]' : '[v]') : '';
  g += `${cat}concat=n=${segs.length}:v=${hasV ? 1 : 0}:a=${hasA ? 1 : 0}${vOut}${hasA ? '[a]' : ''}`;
  if (hasV && scale) g += `;[vc]scale=-2:${scale}[v]`;
  return g;
};
