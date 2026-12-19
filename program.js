const Programs = (() => {
  const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const temperature = value => value == null || !Number.isFinite(Number(value)) ? "–" : `${Number(value).toFixed(1)}°C`;
  const time = minutes => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const color = value => {
    if (value == null || !Number.isFinite(Number(value))) return "#7e8d9b";
    const ratio = Math.max(0, Math.min(1, (Number(value) - 10) / 14));
    const start = [54, 125, 181], end = [238, 129, 82];
    return `rgb(${start.map((n, i) => Math.round(n + ratio * (end[i] - n))).join(",")})`;
  };
  function dayFor(timezone, date = new Date()) {
    try {
      const weekday = new Intl.DateTimeFormat("en-US", {weekday:"short", ...(timezone ? {timeZone:timezone} : {})}).format(date);
      const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(weekday);
      if (day < 0) throw new Error("Unrecognized weekday.");
      return {day, timezone:timezone || null};
    } catch (error) {
      console.warn("Could not use the reported thermostat time zone:", error);
      return {day:(date.getDay()+6)%7, timezone:null};
    }
  }
  function segments(program) {
    const zones = program.zones || [];
    const timetable = (program.timetable || []).filter(slot => slot && Number.isInteger(slot.m_offset) && slot.m_offset >= 0 && slot.m_offset < 10080).slice().sort((a, b) => a.m_offset - b.m_offset);
    if (!timetable.length) return [];
    return days.map((day, index) => {
      const start = index * 1440, end = start + 1440;
      const current = timetable.filter(slot => slot.m_offset <= start).pop() || timetable[timetable.length - 1];
      const points = [{m_offset: start, id: current.id}, ...timetable.filter(slot => slot.m_offset > start && slot.m_offset < end)];
      return {day, slots: points.map((point, i) => {
        const zone = zones.find(item => item && item.id == point.id) || {};
        return {start: point.m_offset - start, end: (points[i + 1]?.m_offset ?? end) - start, id: point.id, name: zone.name || `Zone ${point.id}`, temp: zone.temp};
      })};
    });
  }
  function week(program, selectedDay, today) {
    const schedule = segments(program);
    if (!schedule.length) return "<span class='k'>No timetable</span>";
    const used = new Map();
    const rows = schedule.map(({day, slots}, index) => {
      const bars = slots.map(slot => {
        used.set(slot.id, slot);
        const description = `${time(slot.start)} – ${time(slot.end)}: ${slot.name}, ${temperature(slot.temp)}`;
        return `<i style="width:${(slot.end-slot.start)/14.4}%;background:${color(slot.temp)}" title="${escape(description)}"></i>`;
      }).join("");
      const label = `View ${day} schedule${index === today ? " (today)" : ""}`;
      return `<button type="button" class="sec program-day" data-day="${index}" aria-label="${label}" aria-pressed="${index === selectedDay}">${day.slice(0, 3)}</button><div><div class="bar" aria-hidden="true">${bars}</div></div>`;
    }).join("");
    const legend = [...used.values()].map(slot => `<span><i style="background:${color(slot.temp)}"></i>${escape(slot.name)} ${temperature(slot.temp)}</span>`).join("");
    return `<div class="week">${rows}<div></div><div class="hours"><span>00h</span><span>06h</span><span>12h</span><span>18h</span><span>24h</span></div></div><div class="legend">${legend}</div>`;
  }
  function table(program, selectedDay = null) {
    const allDays = segments(program);
    const schedule = selectedDay == null ? allDays : allDays.filter((_, index) => index === selectedDay);
    if (!schedule.length) return "<p>No timetable available.</p>";
    const rows = schedule.flatMap(({day, slots}) => slots.map(slot => `<tr>${selectedDay == null ? `<td>${day}</td>` : ""}<td>${time(slot.start)} – ${time(slot.end)}</td><td>${escape(slot.name)}</td><td>${temperature(slot.temp)}</td></tr>`)).join("");
    return `<table><thead><tr>${selectedDay == null ? "<th>Day</th>" : ""}<th>Time</th><th>Zone</th><th>Target</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  function validTimetable(program) {
    if (!Array.isArray(program?.zones) || !Array.isArray(program?.timetable) || !program.timetable.length) return false;
    const offsets = new Set();
    for (const slot of program.timetable) {
      if (!slot || !Number.isInteger(slot.m_offset) || slot.m_offset < 0 || slot.m_offset >= 10080 ||
          offsets.has(slot.m_offset) || program.zones.filter(zone => zone && zone.id === slot.id).length !== 1) return false;
      offsets.add(slot.m_offset);
    }
    return true;
  }
  function nextChange(program, timezone, date = new Date()) {
    if (!validTimetable(program)) return null;
    const local = dayFor(timezone, date);
    const parts = new Intl.DateTimeFormat("en-GB", {hour:"2-digit", minute:"2-digit", hourCycle:"h23",
      ...(local.timezone ? {timeZone:local.timezone} : {})}).formatToParts(date);
    const hour = Number(parts.find(part => part.type === "hour")?.value);
    const minute = Number(parts.find(part => part.type === "minute")?.value);
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
    const offset = local.day * 1440 + hour * 60 + minute;
    const timetable = program.timetable.map(slot => ({
      ...slot, temp:program.zones.find(zone => zone && zone.id === slot.id).temp,
    })).sort((a, b) => a.m_offset - b.m_offset);
    if (timetable.some(slot => typeof slot.temp !== "number" || !Number.isFinite(slot.temp))) return null;
    let current = timetable.length - 1;
    for (let index = 0; index < timetable.length && timetable[index].m_offset <= offset; index++) current = index;
    for (let step = 1; step <= timetable.length; step++) {
      const next = timetable[(current + step) % timetable.length];
      if (next.temp === timetable[current].temp) continue;
      const delta = (next.m_offset - offset + 10080) % 10080 || 10080;
      const daysAway = Math.floor((offset + delta) / 1440) - local.day;
      return {time:time(next.m_offset % 1440), day:Math.floor(next.m_offset / 1440), daysAway};
    }
    return null;
  }
  function draft(program) {
    if (!Array.isArray(program?.zones) || !program.zones.length || !Array.isArray(program.timetable) || !program.timetable.length || typeof program.name !== "string") {
      throw new Error("This program does not contain an editable schedule.");
    }
    const ids = new Set(), offsets = new Set();
    for (const zone of program.zones) {
      if (!Number.isInteger(zone.id) || ids.has(zone.id) || typeof zone.temp !== "number" || !Number.isFinite(zone.temp) || typeof zone.hw !== "boolean") {
        throw new Error("Some zone information is missing; editing is unavailable.");
      }
      ids.add(zone.id);
    }
    for (const slot of program.timetable) {
      if (!Number.isInteger(slot.m_offset) || slot.m_offset < 0 || slot.m_offset >= 10080 || offsets.has(slot.m_offset) || !ids.has(slot.id)) {
        throw new Error("Some schedule information is invalid; editing is unavailable.");
      }
      offsets.add(slot.m_offset);
    }
    return {
      temperatures: program.zones.map(zone => ({id:zone.id, temp:String(zone.temp)})),
      timetable: program.timetable.map(slot => ({
        id:slot.id, day:Math.floor(slot.m_offset / 1440),
        time:time(slot.m_offset % 1440), source:slot.m_offset,
      })),
    };
  }
  function draftPayload(program, edit) {
    const temperatures = edit.temperatures.map(item => {
      const zone = program.zones.find(zone => zone.id === item.id);
      const temp = item.temp.trim() === "" ? NaN : Number(item.temp);
      if (!zone || !Number.isFinite(temp) || (temp !== zone.temp && (temp < 5 || temp > 30 || !Number.isInteger(temp * 2)))) {
        throw new Error("Changed zone temperatures must be 5–30°C in 0.5°C steps.");
      }
      return {id:item.id, temp};
    });
    if (!edit.timetable.length) throw new Error("Keep at least one schedule change in the week.");
    const offsets = new Set();
    const timetable = edit.timetable.map(slot => {
      const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(slot.time);
      if (!match || !Number.isInteger(slot.day) || slot.day < 0 || slot.day > 6 || !program.zones.some(zone => zone.id === slot.id)) {
        throw new Error("Choose a valid time and zone for every schedule change.");
      }
      const m_offset = slot.day * 1440 + Number(match[1]) * 60 + Number(match[2]);
      if (offsets.has(m_offset)) throw new Error("Two schedule changes cannot have the same time.");
      offsets.add(m_offset);
      return {id:slot.id, m_offset, source:slot.source};
    }).sort((a, b) => a.m_offset - b.m_offset);
    return {temperatures, timetable};
  }
  function draftChanged(program, edit) {
    const next = draftPayload(program, edit);
    const original = draftPayload(program, draft(program));
    return JSON.stringify(next) !== JSON.stringify(original);
  }
  function draftProgram(program, edit) {
    const payload = draftPayload(program, edit);
    return {...program,
      zones:program.zones.map(zone => ({...zone, temp:payload.temperatures.find(item => item.id === zone.id).temp})),
      timetable:payload.timetable.map(({id, m_offset}) => ({id, m_offset})),
    };
  }
  function copyDay(program, edit, day) {
    const schedule = segments(draftProgram(program, edit))[day];
    if (!schedule) throw new Error("Choose a valid day to copy.");
    return schedule.slots.map(slot => ({time:time(slot.start), id:slot.id}));
  }
  function pasteDay(program, edit, day, copied) {
    const before = segments(draftProgram(program, edit));
    if (!Number.isInteger(day) || day < 0 || day > 6 || !Array.isArray(copied) || !copied.length) {
      throw new Error("Choose a day to paste.");
    }
    const nextDay = (day + 1) % 7;
    const originals = edit.timetable.filter(slot => slot.day === day);
    const timetable = edit.timetable.filter(slot => slot.day !== day);
    for (const slot of copied) {
      const existing = originals.find(item => item.time === slot.time);
      timetable.push({id:slot.id, time:slot.time, day, source:existing?.source ?? null});
    }
    if (!timetable.some(slot => slot.day === nextDay && slot.time === "00:00") &&
        copied[copied.length - 1].id !== before[nextDay].slots[0].id) {
      timetable.push({id:before[nextDay].slots[0].id, time:"00:00", day:nextDay, source:null});
    }
    if (timetable.length > 1000) throw new Error("The schedule has too many changes to paste this day.");
    const next = {...edit, timetable};
    draftPayload(program, next);
    edit.timetable = timetable;
  }
  function editor(program, edit, day) {
    const temperatures = edit.temperatures.map((item, index) => {
      const zone = program.zones.find(zone => zone.id === item.id);
      return `<label class="program-zone">${escape(zone.name || `Zone ${zone.id}`)} <span><input type="number" step="0.5" min="5" max="30" value="${escape(item.temp)}" data-kind="temp" data-index="${index}" aria-label="${escape(zone.name || `Zone ${zone.id}`)} temperature"> °C</span></label>`;
    }).join("");
    const slots = edit.timetable.map((slot, index) => ({...slot, index})).filter(slot => slot.day === day)
      .sort((a, b) => a.time.localeCompare(b.time));
    const rows = slots.map(slot => {
      const options = program.zones.map(zone => `<option value="${zone.id}"${zone.id === slot.id ? " selected" : ""}>${escape(zone.name || `Zone ${zone.id}`)}</option>`).join("");
      return `<div class="program-edit-row"><label>Start time<input type="time" step="60" value="${escape(slot.time)}" data-kind="time" data-index="${slot.index}"></label><label>Zone<select data-kind="zone" data-index="${slot.index}">${options}</select></label><button type="button" class="sec" data-remove="${slot.index}" aria-label="Remove change at ${escape(slot.time)}">Remove</button></div>`;
    }).join("");
    return `<h4>Zone temperatures</h4><p class="program-note">A zone temperature applies everywhere that zone is used, across the whole week. Changes must be 5–30°C in 0.5°C steps. Hot-water settings are kept unchanged.</p><div class="program-zones">${temperatures}</div><h4>${days[day]} changes</h4><p class="program-note">Each change starts a zone. Before the first change, the previous zone continues from the day before.</p>${rows || "<p class='program-note'>No changes on this day; the previous zone continues.</p>"}<button type="button" class="sec" data-add>Add a change</button>`;
  }
  return {week, table, nextChange, dayFor, dayName: index => days[index], draft, draftPayload, draftChanged, draftProgram, copyDay, pasteDay, editor};
})();
