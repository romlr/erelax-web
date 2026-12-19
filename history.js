// Shared history helpers. Netatmo returns max 1024 points per call, so the scale is chosen from the range.
const Hist = {
  scaleFor(sec) {
    const d = sec / 86400;
    return d <= 14 ? ["30min", 1800] : d <= 85 ? ["3hours", 10800] : d <= 700 ? ["1day", 86400] : ["1week", 604800];
  },
  async load(dev, mod, from, to, scale) {
    return this.loadSeries(dev, mod, from, to, scale, "temperature,sp_temperature",
      (t, duration, v) => ({t, duration, temp: v[0], sp: v[1]}));
  },
  async loadActivity(dev, mod, from, to, scale) {
    return this.loadSeries(dev, mod, from, to, scale, "sum_boiler_on,sum_boiler_off",
      (t, duration, v) => ({t, duration, on: v[0], off: v[1]}));
  },
  async loadSeries(dev, mod, from, to, scale, types, point) {
    const step = {"30min": 1800, "3hours": 10800, "1day": 86400, "1week": 604800, "1month": 2592000}[scale];
    const pts = [];
    let begin = from;
    for (let i = 0; i < 12 && begin < to; i++) {  // page through 1024-point windows
      const r = await fetch(`/api/measure?device_id=${encodeURIComponent(dev)}&module_id=${encodeURIComponent(mod)}&scale=${encodeURIComponent(scale)}&type=${encodeURIComponent(types)}&date_begin=${begin}&date_end=${to}`);
      const d = await r.json();
      if (!r.ok || d.status === "error") throw new Error(d.error?.message || d.error || "History request failed.");
      let last = begin;
      for (const b of d.body || []) {
        let ts = b.beg_time;
        (b.value || []).forEach((v, k) => {
          const duration = (Array.isArray(b.step_time) ? b.step_time[k] : b.step_time) || step;
          pts.push(point(ts, duration, v));
          last = Math.max(last, ts);
          ts += duration;
        });
      }
      if ((d.body || []).reduce((n, b) => n + (b.value || []).length, 0) < 1000) break;
      begin = last + step;
    }
    return pts.filter(p => p.t >= from && p.t <= to).sort((a, b) => a.t - b.t);
  },
  async loadChart(dev, mod, from, to, scale) {
    const [temperature, activity] = await Promise.allSettled([
      this.load(dev, mod, from, to, scale),
      this.loadActivity(dev, mod, from, to, scale),
    ]);
    if (temperature.status === "rejected") throw temperature.reason;
    return {points: temperature.value, to,
      activity: activity.status === "fulfilled" ? activity.value : [],
      activityError: activity.status === "rejected" ? (activity.reason?.message || String(activity.reason)) : null};
  },
  chart(pts, o = {}) {
    if (!pts.length) return "No data for this period.";
    const validActivity = (o.activity || []).filter(p =>
      Number.isFinite(p.t) && Number.isFinite(p.duration) && p.duration > 0 &&
      Number.isFinite(p.on) && p.on >= 0 && Number.isFinite(p.off) && p.off >= 0 &&
      Number.isFinite(p.on + p.off) && p.on + p.off > 0);
    const showActivity = o.showActivity !== false;
    const visibleActivity = showActivity ? validActivity : [];
    const W = 900, H = o.h || 300, L = 40, B = 24, T = 10, R = validActivity.length ? 45 : 10;
    const tempBottom = H - B, plotHeight = tempBottom - T;
    const vals = pts.flatMap(p => [p.temp, p.sp]).filter(Number.isFinite);
    if (!vals.length) return "No temperature data for this period.";
    const lo = Math.floor(Math.min(...vals) - 1), hi = Math.ceil(Math.max(...vals) + 1);
    const t0 = pts[0].t;
    const end = validActivity.reduce((last, p) => Math.max(last, Math.min(p.t + p.duration, o.to ?? Infinity)), t0);
    const t1 = Math.max(pts[pts.length - 1].t, end, t0 + 1);
    const x = ts => L + (ts - t0) / Math.max(1, t1 - t0) * (W - L - R);
    const y = v => T + (hi - v) / (hi - lo) * (tempBottom - T);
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
    const bars = visibleActivity.map(p => {
      const start = Math.max(p.t, t0), stop = Math.min(p.t + p.duration, t1, o.to ?? Infinity);
      if (stop <= start) return "";
      const width = x(stop) - x(start), barWidth = width > 2 ? width - 1 : width;
      const percent = 100 * p.on / (p.on + p.off), onHeight = plotHeight * percent / 100;
      const title = `${new Date(start * 1000).toLocaleString()} – ${new Date(stop * 1000).toLocaleString()}\nBoiler on ${percent.toFixed(1)}%, off ${(100 - percent).toFixed(1)}%`;
      const zeroMarker = percent === 0 ? `<rect x="${x(start).toFixed(2)}" y="${tempBottom - 2}" width="${barWidth.toFixed(2)}" height="2" fill="var(--activity)" pointer-events="none"/>` : "";
      return `<g class="activity-bar"><title>${title}</title><rect x="${x(start).toFixed(2)}" y="${T}" width="${barWidth.toFixed(2)}" height="${plotHeight}" fill="transparent"/><rect class="activity-fill" x="${x(start).toFixed(2)}" y="${(tempBottom - onHeight).toFixed(2)}" width="${barWidth.toFixed(2)}" height="${onHeight.toFixed(2)}" fill="var(--activity)" fill-opacity=".55" pointer-events="none"/>${zeroMarker}</g>`;
    }).join("");
    const axis = visibleActivity.length ? [0, 50, 100].map(p =>
      `<text x="${W - R + 6}" y="${T + plotHeight * (1 - p / 100) + 4}" text-anchor="start" font-size="10" fill="var(--mut)">${p}%</text>`).join("") : "";
    const escape = s => String(s).replace(/[&<>]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]));
    const activityNote = o.activityError ? `Boiler activity unavailable: ${escape(o.activityError)}` :
      !validActivity.length ? "No boiler activity data for this period." : "";
    return `<svg viewBox="0 0 ${W} ${H}" width="100%">${grid}${xl}${axis}${bars}
      <path d="${line("sp")}" stroke="var(--acc)" stroke-width="2" fill="none" stroke-dasharray="5 4"/>
      <path d="${line("temp")}" stroke="var(--cool)" stroke-width="2.5" fill="none"/>${pts.length < 600 ? tip : ""}</svg>
      <div class="legend"><span><i style="background:var(--cool)"></i>Measured</span><span><i style="background:var(--acc)"></i>Target</span><span>${pts.length} points</span>${visibleActivity.length ? '<span><i style="background:var(--activity)"></i>Heating activity</span>' : ""}</div>
      <div class="history-note">${!showActivity ? "" : visibleActivity.length ? "Boiler on percentage uses reported on/off time; the remainder is off. Activity may include hot water." : activityNote}</div>`;
  },
};
