const Programs = (() => {
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const temperature = value => value == null || !Number.isFinite(Number(value)) ? "–" : `${Number(value).toFixed(1)}°C`;
  const time = minutes => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const color = value => {
    if (value == null || !Number.isFinite(Number(value))) return "#7e8d9b";
    const ratio = Math.max(0, Math.min(1, (Number(value) - 10) / 14));
    const start = [54, 125, 181], end = [238, 129, 82];
    return `rgb(${start.map((n, i) => Math.round(n + ratio * (end[i] - n))).join(",")})`;
  };
  function segments(program) {
    const zones = program.zones || [];
    const timetable = (program.timetable || []).filter(slot => Number.isInteger(slot.m_offset) && slot.m_offset >= 0 && slot.m_offset < 10080).slice().sort((a, b) => a.m_offset - b.m_offset);
    if (!timetable.length) return [];
    return days.map((day, index) => {
      const start = index * 1440, end = start + 1440;
      const current = timetable.filter(slot => slot.m_offset <= start).pop() || timetable[timetable.length - 1];
      const points = [{m_offset: start, id: current.id}, ...timetable.filter(slot => slot.m_offset > start && slot.m_offset < end)];
      return {day, slots: points.map((point, i) => {
        const zone = zones.find(item => item.id == point.id) || {};
        return {start: point.m_offset - start, end: (points[i + 1]?.m_offset ?? end) - start, id: point.id, name: zone.name || `Zone ${point.id}`, temp: zone.temp};
      })};
    });
  }
  function week(program) {
    const schedule = segments(program);
    if (!schedule.length) return "<span class='k'>No timetable</span>";
    const used = new Map();
    const rows = schedule.map(({day, slots}) => {
      const bars = slots.map(slot => {
        used.set(slot.id, slot);
        const description = `${time(slot.start)} – ${time(slot.end)}: ${slot.name}, ${temperature(slot.temp)}`;
        return `<i style="width:${(slot.end-slot.start)/14.4}%;background:${color(slot.temp)}" title="${escape(description)}"></i>`;
      }).join("");
      return `<div>${day}</div><div><div class="bar">${bars}</div></div>`;
    }).join("");
    const legend = [...used.values()].map(slot => `<span><i style="background:${color(slot.temp)}"></i>${escape(slot.name)} ${temperature(slot.temp)}</span>`).join("");
    return `<div class="week">${rows}<div></div><div class="hours"><span>00h</span><span>06h</span><span>12h</span><span>18h</span><span>24h</span></div></div><div class="legend">${legend}</div>`;
  }
  function table(program) {
    const schedule = segments(program);
    if (!schedule.length) return "<p>No timetable available.</p>";
    const rows = schedule.flatMap(({day, slots}) => slots.map(slot => `<tr><td>${day}</td><td>${time(slot.start)} – ${time(slot.end)}</td><td>${escape(slot.name)}</td><td>${temperature(slot.temp)}</td></tr>`)).join("");
    return `<table><thead><tr><th>Day</th><th>Time</th><th>Zone</th><th>Target</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  return {week, table};
})();
