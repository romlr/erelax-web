// Shared history helpers. Netatmo returns max 1024 points per call, so the scale is chosen from the range.
const Hist = {
  scaleFor(sec) {
    const d = sec / 86400;
    return d <= 14 ? ["30min", 1800] : d <= 85 ? ["3hours", 10800] : d <= 700 ? ["1day", 86400] : ["1week", 604800];
  },
  async load(dev, mod, from, to, scale) {
    const step = {"30min": 1800, "3hours": 10800, "1day": 86400, "1week": 604800, "1month": 2592000}[scale];
    const pts = [];
    let begin = from;
    for (let i = 0; i < 12 && begin < to; i++) {  // page through 1024-point windows
      const r = await fetch(`/api/measure?device_id=${encodeURIComponent(dev)}&module_id=${encodeURIComponent(mod)}&scale=${scale}&date_begin=${begin}&date_end=${to}`);
      const d = await r.json();
      if (!r.ok) throw d.error;
      let last = begin;
      for (const b of d.body || []) {
        const st = Array.isArray(b.step_time) ? null : (b.step_time || step);
        (b.value || []).forEach((v, k) => {
          const ts = b.beg_time + (Array.isArray(b.step_time) ? b.step_time.slice(0, k).reduce((a, x) => a + x, 0) : k * st);
          pts.push({t: ts, temp: v[0], sp: v[1]});
          last = Math.max(last, ts);
        });
      }
      if ((d.body || []).reduce((n, b) => n + (b.value || []).length, 0) < 1000) break;
      begin = last + step;
    }
    return pts.filter(p => p.t >= from && p.t <= to).sort((a, b) => a.t - b.t);
  },
  chart(pts, o = {}) {
    if (!pts.length) return "No data for this period.";
    const W = 900, H = o.h || 300, L = 40, B = 24, T = 10, R = 10;
    const vals = pts.flatMap(p => [p.temp, p.sp]).filter(v => v != null);
    const lo = Math.floor(Math.min(...vals) - 1), hi = Math.ceil(Math.max(...vals) + 1);
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t || t0 + 1;
    const x = ts => L + (ts - t0) / Math.max(1, t1 - t0) * (W - L - R);
    const y = v => T + (hi - v) / (hi - lo) * (H - T - B);
    const line = k => {
      let dd = "", pen = false;
      for (const p of pts) { if (p[k] == null) { pen = false; continue; } dd += `${pen ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p[k]).toFixed(1)}`; pen = true; }
      return dd;
    };
    let grid = "";
    for (let v = lo; v <= hi; v += Math.max(1, Math.round((hi - lo) / 6)))
      grid += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--mut)">${v}°</text>`;
    const span = t1 - t0, fmt = ts => new Date(ts * 1000).toLocaleString([], span > 3 * 86400 ? {day: "2-digit", month: "short", year: span > 300 * 86400 ? "2-digit" : undefined} : {weekday: "short", hour: "2-digit", minute: "2-digit"});
    let xl = "";
    for (let i = 0; i <= 5; i++) { const ts = t0 + span * i / 5; xl += `<text x="${x(ts)}" y="${H - 6}" text-anchor="${i == 0 ? "start" : i == 5 ? "end" : "middle"}" font-size="11" fill="var(--mut)">${fmt(ts)}</text>`; }
    const tip = pts.map(p => `<circle cx="${x(p.t).toFixed(1)}" cy="${y(p.temp ?? p.sp).toFixed(1)}" r="5" fill="transparent"><title>${new Date(p.t * 1000).toLocaleString()}\nTemp ${p.temp ?? "–"}°C  Target ${p.sp ?? "–"}°C</title></circle>`).join("");
    return `<svg viewBox="0 0 ${W} ${H}" width="100%">${grid}${xl}
      <path d="${line("sp")}" stroke="var(--acc)" stroke-width="2" fill="none" stroke-dasharray="5 4"/>
      <path d="${line("temp")}" stroke="var(--cool)" stroke-width="2.5" fill="none"/>${pts.length < 600 ? tip : ""}</svg>
      <div class="legend"><span><i style="background:var(--cool)"></i>Measured</span><span><i style="background:var(--acc)"></i>Target</span><span>${pts.length} points</span></div>`;
  },
};
