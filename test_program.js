const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const program = {
  name: "Home", program_id: "one", selected: true,
  zones: [{id: 1, name: "Night <safe>", temp: 16, hw: false}, {id: 2, name: "Day", temp: 21, hw: true}],
  timetable: [{m_offset: 360, id: 2}, {m_offset: 1320, id: 1}],
};

function programs(DateClass = Date) {
  const context = vm.createContext({Date:DateClass, Intl});
  vm.runInContext(fs.readFileSync("program.js", "utf8") + ";globalThis.Programs=Programs", context);
  return context.Programs;
}

test("day selector shows the selected day and preserves overnight schedule and escaping", () => {
  const ui = programs();
  const week = ui.week(program, 0, 0);
  assert.equal((week.match(/class="sec program-day"/g) || []).length, 7);
  assert.match(week, /aria-label="View Monday schedule \(today\)" aria-pressed="true"/);
  const monday = ui.table(program, 0);
  assert.match(monday, /00:00 – 06:00/);
  assert.match(monday, /Night &lt;safe&gt;/);
  assert.match(monday, /06:00 – 22:00/);
  assert.doesNotMatch(monday, /<th>Day<\/th>|Tuesday/);
  assert.match(ui.table(program), /<th>Day<\/th>/);
  assert.match(ui.table(program), /Sunday/);
});

function page(fetchOverride) {
  const elements = {};
  const element = () => ({
    value: "", innerHTML: "", textContent: "", disabled: false, hidden: false, dataset: {}, options: [],
    addEventListener(event, callback) { this[event] = callback; },
    replaceChildren() { this.options = []; this.value = ""; },
    add(option) { this.options.push(option); if (this.options.length === 1 || option.selected) this.value = String(option.value); },
    querySelectorAll() { return []; },
  });
  for (const id of ["device", "program", "message", "timezone", "day-heading", "details", "all-details", "full-schedule",
    "activate", "edit", "reload", "editor-card", "editor-fields", "editor", "save", "cancel", "edit-error",
    "copy-day", "paste-day", "copy-message"]) elements[id] = element();
  let buttons = [];
  elements.week = {
    set innerHTML(html) {
      buttons = [...html.matchAll(/data-day="(\d+)"/g)].map(match => ({
        dataset: {day: match[1]}, addEventListener(event, callback) { this[event] = callback; },
        focus() { this.focused = true; },
      }));
    },
    querySelectorAll() { return buttons; },
    querySelector(selector) { return buttons.find(button => selector === `[data-day="${button.dataset.day}"]`); },
  };
  const requests = [];
  const activeProgram = structuredClone(program);
  const otherProgram = {...structuredClone(program), program_id:"two", name:"Other", selected:false};
  class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : ["2026-03-29T23:30:00Z"])); } }
  const context = vm.createContext({
    document: {getElementById: id => elements[id]},
    location: {search: ""}, URLSearchParams, Programs: programs(FixedDate), Date: FixedDate, Intl,
    Option: class { constructor(text, value) { this.text = text; this.value = value; this.selected = false; } },
    fetch: async (...args) => {
      requests.push(args);
      if (fetchOverride) return fetchOverride(...args);
      return {ok: true, json: async () => ({status: "ok", body: {devices: [{
        _id: "device", place: {timezone: "Europe/Paris"}, modules: [{
          _id: "module", module_name: "Room", therm_program_list: [activeProgram, otherProgram],
        }],
      }]}})};
    },
  });
  const script = fs.readFileSync("program.html", "utf8").match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/init\(\);\s*$/, "");
  vm.runInContext(`${script};globalThis.initPage=init`, context);
  return {context, elements, requests, activeProgram, otherProgram, buttons:() => buttons};
}

test("program selection and day navigation only preview schedules", async () => {
  const {context, elements, requests, activeProgram, buttons} = page();
  await context.initPage();
  assert.equal(elements.message.textContent, "Reported active program");
  assert.equal(elements["day-heading"].textContent, "Monday schedule");
  assert.match(elements.timezone.textContent, /Europe\/Paris/);
  elements.program.value = "1";
  elements.program.change();
  assert.match(elements.message.textContent, /Preview only/);
  buttons()[6].click();
  assert.equal(elements["day-heading"].textContent, "Sunday schedule");
  assert.equal(buttons()[6].focused, true);
  activeProgram.selected = false;
  elements.program.change();
  assert.match(elements.message.textContent, /active program not reported/);
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], "/api/status?fresh=1");
});

test("draft validates duplicate times and temperature changes and keeps original untouched", () => {
  const ui = programs(), copy = structuredClone(program), draft = ui.draft(copy);
  draft.timetable[0].time = "07:00";
  draft.temperatures[0].temp = "17.5";
  assert.equal(ui.draftChanged(copy, draft), true);
  assert.equal(ui.draftPayload(copy, draft).timetable[0].m_offset, 420);
  assert.equal(ui.draftProgram(copy, draft).zones[0].hw, false);
  assert.equal(copy.timetable[0].m_offset, 360);
  draft.timetable[1].time = "07:00";
  assert.throws(() => ui.draftPayload(copy, draft), /same time/);
  draft.timetable[1].time = "22:00";
  draft.temperatures[0].temp = "31";
  assert.throws(() => ui.draftPayload(copy, draft), /5–30/);
});

test("next target change uses thermostat time, skips equal targets, and wraps the week", () => {
  const ui = programs();
  const weekly = {zones:[{id:0,temp:20}, {id:1,temp:20}, {id:2,temp:16}],
    timetable:[{id:0,m_offset:360}, {id:1,m_offset:720}, {id:2,m_offset:1200}]};
  const next = (date, schedule = weekly) => ui.nextChange(schedule, "Europe/Paris", new Date(date));
  assert.equal(next("2026-03-30T08:00:00Z").time, "20:00");
  assert.equal(next("2026-03-30T18:00:00Z").time, "06:00");
  assert.equal(next("2026-03-30T18:00:00Z").daysAway, 7);
  assert.equal(next("2026-03-29T21:30:00Z").time, "06:00");
  assert.equal(next("2026-03-29T21:30:00Z").daysAway, 1);
  assert.equal(next("2026-03-30T04:00:00Z").time, "20:00");
  assert.equal(next("2026-03-30T08:00:00Z", {...weekly, zones:weekly.zones.map(zone => ({...zone, temp:20}))}), null);
  assert.equal(next("2026-03-30T08:00:00Z", {...weekly, zones:[{id:0}, {id:1,temp:20}, {id:2,temp:16}]}), null);
});

test("activation requires a click and blocks further writes on an uncertain response", async () => {
  const first = page();
  await first.context.initPage();
  first.elements.program.value = "1";
  first.elements.program.change();
  assert.equal(first.elements.activate.disabled, false);
  let resolve;
  const original = first.context.fetch;
  first.context.fetch = (...args) => args[0] === "/api/program" ?
    new Promise(done => { resolve = () => done({ok:false, json:async () => ({error:"Not confirmed", uncertain:true})}); }) : original(...args);
  const pending = first.elements.activate.click();
  assert.equal(first.elements.program.disabled, true);
  assert.equal(first.elements.activate.disabled, true);
  resolve();
  await pending;
  assert.equal(first.elements.activate.disabled, true);
  assert.equal(first.elements.reload.hidden, false);
  assert.match(first.elements.message.textContent, /Not confirmed/);
});

test("editing is a draft and explicit save sends the selected program and changes", async () => {
  const first = page();
  await first.context.initPage();
  first.elements.edit.click();
  assert.equal(first.elements.device.disabled, true);
  assert.equal(first.elements.save.disabled, true);
  first.elements.editor.input({target:{dataset:{kind:"temp", index:"0"}, value:"17.5"}});
  assert.equal(first.elements.save.disabled, false);
  let submitted;
  first.context.fetch = async (url, options) => {
    if (url === "/api/program") {
      submitted = JSON.parse(options.body);
      return {ok:false, json:async () => ({error:"Denied", uncertain:false})};
    }
    throw new Error("Unexpected request");
  };
  await first.elements.save.click();
  assert.equal(submitted.action, "save");
  assert.equal(submitted.program_id, "one");
  assert.equal(submitted.baseline.zones[0].temp, 16);
  assert.equal(submitted.edit.temperatures[0].temp, 17.5);
  assert.equal(first.elements.save.disabled, true);
  assert.equal(first.elements.reload.hidden, false);
});

test("confirmed activation reloads the same program and reports the fresh selection", async () => {
  const first = page();
  await first.context.initPage();
  first.elements.program.value = "1";
  first.elements.program.change();
  const calls = [];
  first.context.fetch = async (url, options) => {
    calls.push(url);
    if (url === "/api/program") {
      const body = JSON.parse(options.body);
      assert.equal(body.expected_active, "one");
      assert.equal(body.program_id, "two");
      first.activeProgram.selected = false;
      first.otherProgram.selected = true;
      return {ok:true, json:async () => ({confirmed:true})};
    }
    return {ok:true, json:async () => ({status:"ok", body:{devices:[{
      _id:"device", modules:[{_id:"module", therm_program_list:[first.activeProgram, first.otherProgram]}],
    }]}})};
  };
  await first.elements.activate.click();
  assert.deepEqual(calls, ["/api/program", "/api/status?fresh=1"]);
  assert.equal(first.elements.program.value, "1");
  assert.equal(first.elements.activate.disabled, true);
  assert.match(first.elements.message.textContent, /confirmed/);
});

test("adding and removing a change affects only the draft until cancelled", async () => {
  const first = page();
  await first.context.initPage();
  first.elements.edit.click();
  first.elements.editor.click({target:{dataset:{add:""}}});
  assert.equal(first.elements.save.disabled, false);
  assert.match(first.elements.editor.innerHTML, /07:|06:01/);
  first.elements.editor.click({target:{dataset:{remove:"2"}}});
  assert.equal(first.elements.save.disabled, true);
  first.elements.cancel.click();
  assert.equal(first.elements["editor-card"].hidden, true);
  assert.equal(first.requests.length, 1);
});

test("copy and paste reproduces inherited midnight and preserves other days including week wrap", () => {
  const ui = programs();
  const fullWeek = {...structuredClone(program), timetable:[
    {m_offset:360, id:2}, {m_offset:1320, id:1},
    {m_offset:2040, id:2}, {m_offset:9720, id:2},
  ]};
  for (const destination of [1, 6]) {
    const edit = ui.draft(fullWeek);
    const before = ui.draftProgram(fullWeek, edit);
    const copied = ui.copyDay(fullWeek, edit, 0);
    ui.pasteDay(fullWeek, edit, destination, copied);
    const after = ui.draftProgram(fullWeek, edit);
    assert.equal(ui.table(after, destination), ui.table(before, 0));
    for (let day = 0; day < 7; day++) {
      if (day !== destination) assert.equal(ui.table(after, day), ui.table(before, day));
    }
    const payload = ui.draftPayload(fullWeek, edit);
    assert.ok(payload.timetable.some(slot => slot.m_offset === ((destination + 1) % 7) * 1440 && slot.id === 2));
    const sources = payload.timetable.map(slot => slot.source).filter(source => source !== null);
    assert.equal(new Set(sources).size, sources.length);
  }
});

test("copy and paste work within a draft without sending a command", async () => {
  const first = page();
  await first.context.initPage();
  first.elements.edit.click();
  first.elements["copy-day"].click();
  assert.match(first.elements["copy-message"].textContent, /Monday copied/);
  assert.equal(first.elements["paste-day"].disabled, true);
  first.buttons()[1].click();
  assert.equal(first.elements["paste-day"].disabled, false);
  first.elements["paste-day"].click();
  assert.match(first.elements["copy-message"].textContent, /Monday pasted to Tuesday/);
  assert.equal(first.elements.save.disabled, false);
  assert.match(first.elements.details.innerHTML, /00:00 – 06:00/);
  assert.match(first.elements.details.innerHTML, /06:00 – 22:00/);
  assert.equal(first.requests.length, 1);
  first.elements.cancel.click();
  first.elements.edit.click();
  assert.equal(first.elements["paste-day"].disabled, true);
});

test("invalid draft cannot be copied or overwritten by paste", () => {
  const ui = programs(), edit = ui.draft(program);
  const copied = ui.copyDay(program, edit, 0);
  edit.timetable[0].time = "";
  const before = JSON.stringify(edit);
  assert.throws(() => ui.copyDay(program, edit, 0), /valid time/);
  assert.throws(() => ui.pasteDay(program, edit, 1, copied), /valid time/);
  assert.equal(JSON.stringify(edit), before);
});
