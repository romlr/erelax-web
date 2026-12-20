const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function harness(options = {}) {
  const html = fs.readFileSync("index.html", "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/render\(\);setInterval\(render,300000\);setTimeout\(scheduleClockTick,60000 - Date.now\(\) % 60000\);/, "");
  const timers = [], writes = [], reads = [];
  let reported = options.target === undefined ? 20.5 : options.target, outdoor = 7.5, outcome = "ok", away = options.away ?? false, manual = options.manual ?? true,
    manualEnd = options.manualEnd,
    system = options.system === undefined ? "winter" : options.system, boost = false, reachable = true, readGate = null, failRead = false, failMarkup = false, markup = "";
  const element = () => ({
    disabled: false, hidden: true, textContent: "", innerHTML: "", value: "", attributes: {}, dataset: {},
    addEventListener(event, callback) { this[event] = callback; },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    add() {},
  });

  const nodes = {".minus": element(), ".plus": element(), ".resume-schedule": element(),
    ".override-message": element(), ".dial": element(), ".mode-value": element(),
    ".today-label": element(), ".mode-until": element(), ".schedule-link": element(),
    ".action-away": element(), ".action-away_resume": element(),
    ".action-winter": element(), ".action-summer": element(), ".action-frost": element(), ".action-boost": element(),
    ".device-connection": {...element(), classList: {toggle(name, value) { this[name] = value; }}},
    ".heating-label": element(), ".heating-chip": {...element(), classList: {toggle(name, value) { this[name] = value; }}},
    ".mode-chip": {...element(), classList: {toggle(name, value) { this[name] = value; }}}};
  const temperatureMessage = nodes[".override-message"], modeMessage = element();
  nodes[".mode-controls .override-message"] = modeMessage;
  const exposedNodes = new Proxy(nodes, {get(target, key) {
    return key === ".override-message" && modeMessage.textContent ? modeMessage : target[key];
  }});
  const controls = {querySelector: selector => nodes[selector]};
  const card = {isConnected: true, querySelector: selector => selector === ".override" ? controls : nodes[selector]};
  const main = {innerHTML: "existing dashboard", replaceChildren(fragment) { this.children = fragment.children; }};
  const mini = element(), historyCalls = [];
  const connection = element(), updated = element(), refresh = element();
  const historyCard = {querySelector: selector => selector === ".mini" ? mini : null};
  const document = {
    getElementById: id => id === "m" ? main : id === "connection" ? connection : id === "upd" ? updated : id === "refresh-status" ? refresh : element(),
    createDocumentFragment() { return {children: [], append(...children) { this.children.push(...children); }}; },
    createElement() {
      return {set innerHTML(html) {
        if (failMarkup) { failMarkup = false; throw new Error("Cannot render"); }
        markup = html;
        this.children = [...html.matchAll(/<(?:div|details) class="card(?: [^"]*)?"[^>]*>(?:<h3[^>]*>)?([^<]*)/g)]
          .map(match => match[0].includes("thermostat-card") ? card :
            match[1].includes("Last 24 h") ? historyCard : {});
      }};
    },
  };
  let now = options.now;
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return new Date(now).getTime(); }
  }
  let schedulePrograms = options.programs;
  const context = vm.createContext({
    document, Hist: {loadChart: (...args) => { historyCalls.push(args); return Promise.resolve({points: [], activity: []}); },
      mount: container => { container.innerHTML = "<svg>history chart</svg>"; }},
    Date: options.now ? FixedDate : Date, Intl,
    Option: class {}, confirm: () => { throw new Error("Unexpected confirmation"); },
    setTimeout: (callback, delay) => timers.push({callback, delay}),
    fetch: async (url, requestOptions) => {
      if (url === "/api/override") {
        writes.push(JSON.parse(requestOptions.body));
        if (outcome === "uncertain") throw new Error("Connection lost");
        if (outcome === "rejected") return {ok: false, status: 409, json: async () => ({error: "Target changed"})};
        const request = writes[writes.length - 1];
        return {ok: true, json: async () => request.action === "set" ?
          ({ok: true, target: 21, endtime: 2000000000}) : ({ok: true, action: request.action})};
      }
      reads.push({url, options: requestOptions});
      if (failRead) { failRead = false; throw new Error("Connection lost"); }
      const data = {status: "ok", time_server: options.serviceTime, body: {devices: [
        {_id: "d", place: {timezone: options.timezone}, system_mode: system, setpoint_hwb: {setpoint_activate: boost},
          outdoor_temperature: {te: outdoor}, modules: [{_id: "m", therm_system_mode: options.moduleSystem, reachable, last_therm_seen: 1700000000, boiler_status: true, measured: {temperature: 20, setpoint_temp: reported},
          therm_program_list:schedulePrograms, setpoint_manual: {setpoint_activate: manual && !away, ...(manualEnd === undefined ? {} : {setpoint_endtime:manualEnd})}, setpoint_away: {setpoint_activate: away}}]},
      ]}};
      if (readGate) { const gate = readGate; readGate = null; await gate; }
      return {ok: true, json: async () => data};
    },
  });
  vm.runInContext(fs.readFileSync("program.js", "utf8"), context);
  vm.runInContext(`${script};globalThis.setup=setupOverride;globalThis.modeFor=modeFor;globalThis.modeClass=modeClass;globalThis.heatingFor=heatingFor;globalThis.dial=dial;globalThis.canResume=canResume;globalThis.scheduleReported=scheduleReported;globalThis.renderDashboard=render;globalThis.renderHelp=help;globalThis.refreshClocks=refreshScheduleClocks;globalThis.scheduleData=todayScheduleData`, context);
  context.setup(card, {_id: "d", system_mode: system, setpoint_hwb: {setpoint_activate: boost}, setpoint_default_duration: 120},
    {_id: "m", therm_system_mode: options.moduleSystem, measured: {setpoint_temp: reported}, setpoint_away: {setpoint_activate: false}});
  return {nodes: exposedNodes, temperatureMessage, modeMessage, timers, writes, reads, main, mini, connection, updated, refresh, historyCalls, render: context.renderDashboard, help: context.renderHelp, modeFor: context.modeFor, modeClass: context.modeClass, heatingFor: context.heatingFor, dial: context.dial, canResume: context.canResume, scheduleReported: context.scheduleReported, setReported(value) { reported = value; },
    holdNextRead() { let release; readGate = new Promise(resolve => { release = resolve; }); return release; },
    failNextRead() { failRead = true; }, failNextRender() { failMarkup = true; },
    setOutcome(value) { outcome = value; }, setAway(value) { away = value; }, setManual(value) { manual = value; },
    setOutdoor(value) { outdoor = value; }, setSystem(value) { system = value; }, setBoost(value) { boost = value; },
    setReachable(value) { reachable = value; }, setPrograms(value) { schedulePrograms = value; }, setNow(value) { now = value; },
    setManualEnd(value) { manualEnd = value; }, scheduleData:context.scheduleData, refreshClocks: context.refreshClocks, markup() { return markup; }};
}

test("dashboard status stays outside the shared navigation and updates after a read", async () => {
  const pages = ["index.html", "history.html", "program.html", "setup.html"]
    .map(path => fs.readFileSync(path, "utf8"));
  const headers = pages.map(page => page.match(/<header>[\s\S]*?<\/header>/)[0].replace(' class="on"', ""));
  assert.ok(headers.every(header => header === headers[0]));
  assert.match(pages[0], /<\/header>\s*<div class="dashboard-updated"><span id="upd" class="k"><\/span><button id="refresh-status"[^>]*aria-label="Refresh thermostat status"[^>]*>🔄 Refresh<\/button>/);
  const h = harness({serviceTime: 1700000000});
  await h.render();
  assert.match(h.updated.textContent, /^Checked .* · Service data /);
});

test("refresh button fetches fresh status and prevents duplicate clicks", async () => {
  const h = harness();
  const release = h.holdNextRead();
  const pending = h.refresh.click({currentTarget: h.refresh});
  assert.equal(h.refresh.disabled, true);
  assert.equal(h.reads[0].url, "/api/status?fresh=1");
  await h.refresh.click({currentTarget: h.refresh});
  await h.render();
  assert.equal(h.reads.length, 1);
  assert.equal(h.writes.length, 0);
  release();
  await pending;
  assert.equal(h.refresh.disabled, false);
  assert.match(h.updated.textContent, /^Checked /);
});

test("refresh failure is reported and the button can be used again", async () => {
  const h = harness();
  await h.render();
  h.failNextRead();
  await h.refresh.click({currentTarget: h.refresh});
  assert.equal(h.refresh.disabled, false);
  assert.equal(h.connection.hidden, false);
  assert.match(h.connection.textContent, /Could not refresh status/);
  await h.refresh.click({currentTarget: h.refresh});
  assert.equal(h.connection.hidden, true);
});

test("refresh waits for heating command confirmation", async () => {
  const h = harness();
  await h.nodes[".plus"].click();
  await h.refresh.click({currentTarget: h.refresh});
  assert.equal(h.reads.length, 0);
  assert.match(h.connection.textContent, /being confirmed/);
  assert.equal(h.connection.hidden, false);
});

test("older dashboard reads cannot overwrite a manual refresh", async () => {
  const h = harness();
  const release = h.holdNextRead();
  const older = h.render();
  await h.refresh.click({currentTarget: h.refresh});
  const refreshed = h.main.children;
  release();
  await older;
  assert.equal(h.main.children, refreshed);
});

test("help tooltips use hover and keyboard focus rather than click toggles", () => {
  const {help} = harness();
  const first = help('mode "name"', "Details <here>");
  const second = help("mode", "More");
  assert.match(first, /tabindex="0" aria-label="About mode &quot;name&quot;"/);
  assert.match(first, /aria-describedby="help-1".*role="tooltip" id="help-1".*Details &lt;here&gt;/);
  assert.match(second, /aria-describedby="help-2"/);
  assert.doesNotMatch(first, /<details|<summary/);
  const css = fs.readFileSync("style.css", "utf8");
  assert.match(css, /\.help:hover>\.help-tip,\.help:focus-visible>\.help-tip\{display:block\}/);
  assert.doesNotMatch(css, /\.help\[open\]/);
});

test("dashboard retains the history chart without the program card", async () => {
  const h = harness();
  await h.render();
  await Promise.resolve();
  assert.equal(h.main.children.length, 3);
  assert.deepEqual(h.historyCalls[0].slice(0, 2), ["d", "m"]);
  assert.equal(h.mini.innerHTML, "<svg>history chart</svg>");
  assert.doesNotMatch(h.markup(), /class="system-value"/);
  assert.match(fs.readFileSync("index.html", "utf8"), /<a href="\/program">Program<\/a>/);
});

const schedule = {
  selected: true, name: "Home",
  zones: [{id:1, name:"Night <safe>", temp:16}, {id:2, name:"Comfort", temp:21}],
  timetable: [{id:2, m_offset:360}, {id:1, m_offset:1320}],
};

test("dashboard shows next target change inside the schedule badge using thermostat time", async () => {
  const h = harness({programs:[schedule, {...schedule, selected:false, name:"Other"}],
    manual:false, timezone:"Europe/Paris", now:"2026-03-29T23:30:00Z"});
  await h.render();
  assert.match(h.markup(), /class="chip mode-chip mode-schedule"[^>]*>[^<]*<b[^>]*>Schedule<\/b>[\s\S]*?class="today-label"[^>]*>Up to 06:00<\/span>[\s\S]*?<\/div>\s*<button[^>]*class="sec chip resume-schedule"[^>]*>Return to schedule<\/button>\s*<a class="chip schedule-link"/);
  assert.doesNotMatch(h.markup(), /today-slot|Planned today/);
  assert.match(h.markup(), /href="\/program\?device_id=d&amp;module_id=m">Full schedule/);
});

test("dashboard avoids guessing the active or malformed schedule", async () => {
  for (const programs of [[], [schedule, {...schedule}], [{...schedule, timetable:[{id:99, m_offset:0}]}]]) {
    const h = harness({programs, manual:false, timezone:"Europe/Paris", now:"2026-03-29T23:30:00Z"});
    await h.render();
    assert.match(h.markup(), /Up to –/);
  }
});

test("the schedule time is hidden when away, summer, frost or mixed mode prevents relying on it", async () => {
  for (const options of [{away:true}, {manual:false, system:"summer"}, {manual:false, system:"frostguard"}]) {
    const h = harness({...options, programs:[schedule], timezone:"Europe/Paris", now:"2026-03-29T23:30:00Z"});
    await h.render();
    assert.match(h.markup(), /class="mode-until" hidden/);
  }
  const h = harness({now:"2026-03-29T23:30:00Z"});
  const device = {system_mode:"winter", place:{timezone:"Europe/Paris"}};
  assert.equal(h.scheduleData(device, {setpoint_manual:{setpoint_activate:true},
    setpoint_away:{setpoint_activate:true}, therm_program_list:[schedule]}).visible, false);
  assert.equal(h.scheduleData(device, {therm_program_list:[schedule]}).visible, false);
});

test("manual mode shows the reported override expiry instead of the scheduled change", async () => {
  const end = Date.parse("2026-03-30T06:00:00Z") / 1000;
  const h = harness({programs:[schedule], manual:true, manualEnd:end,
    timezone:"Europe/Paris", now:"2026-03-29T23:30:00Z"});
  await h.render();
  assert.match(h.markup(), /class="chip mode-chip mode-manual"[^>]*>[^<]*<b[^>]*>Manual override<\/b>[\s\S]*?class="today-label"[^>]*>Up to 08:00<\/span>[\s\S]*?<\/div>/);
  assert.match(h.markup(), /Reported manual override end time/);
  assert.match(h.markup(), /class="chip schedule-link"[^>]* hidden>Full schedule/);
});

test("schedule link follows the reported manual and schedule modes", async () => {
  const h = harness({manual:true, programs:[schedule], timezone:"Europe/Paris", now:"2026-03-29T23:30:00Z"});
  await h.render();
  assert.match(h.markup(), /class="chip mode-chip mode-manual"(?:(?!<\/div>)[\s\S])*<\/div>\s*<button[^>]*class="sec chip resume-schedule"[^>]*>Return to schedule<\/button>/);
  assert.match(h.markup(), /class="chip schedule-link"[^>]* hidden>Full schedule/);
  assert.equal(h.nodes[".resume-schedule"].hidden, false);
  await h.nodes[".resume-schedule"].click();
  h.setManual(false);
  await h.timers.shift().callback();
  assert.equal(h.nodes[".schedule-link"].hidden, false);
  assert.equal(h.nodes[".resume-schedule"].hidden, true);
  await h.nodes[".plus"].click();
  h.setManual(true);
  h.setReported(21);
  await h.timers.pop().callback();
  assert.equal(h.nodes[".schedule-link"].hidden, true);
});

test("manual expiry requires a valid future reported time and supports legacy data", () => {
  const h = harness({now:"2026-03-29T23:30:00Z"});
  const device = {place:{timezone:"Europe/Paris"}};
  const module = {setpoint_manual:{setpoint_activate:true}, therm_program_list:[schedule]};
  assert.equal(h.scheduleData(device, module).label, "Up to –");
  module.setpoint_manual.setpoint_endtime = "123";
  assert.equal(h.scheduleData(device, module).label, "Up to –");
  module.setpoint_manual.setpoint_endtime = Date.parse("2026-03-29T23:00:00Z") / 1000;
  assert.equal(h.scheduleData(device, module).label, "Up to –");
  const end = Date.parse("2026-03-30T23:00:00Z") / 1000;
  assert.equal(h.scheduleData(device, {setpoint:{setpoint_mode:"manual", setpoint_endtime:end}}).label, "Up to 01:00 (Tue)");
  assert.equal(h.scheduleData(device, {setpoint_manual:{setpoint_activate:false}, setpoint_away:{setpoint_activate:false},
    therm_program_list:[schedule]}).label, "Up to 06:00");
});

test("confirmation refreshes the upcoming time without a new dashboard render", async () => {
  const h = harness({programs:[schedule], timezone:"Europe/Paris", now:"2026-03-29T23:30:00Z"});
  await h.nodes[".plus"].click();
  h.setReported(21);
  h.setManualEnd(Date.parse("2026-03-30T06:00:00Z") / 1000);
  h.setPrograms([{...schedule, timetable:[{id:2, m_offset:480}, {id:1, m_offset:1320}]}]);
  await h.timers.shift().callback();
  assert.equal(h.nodes[".today-label"].textContent, "Up to 08:00");
  assert.equal(h.writes.length, 1);
});

test("upcoming time updates at the scheduled minute without fetching or writing", async () => {
  const h = harness({programs:[schedule], manual:false, timezone:"Europe/Paris", now:"2026-03-30T03:59:00Z"});
  await h.render();
  h.refreshClocks();
  assert.equal(h.nodes[".today-label"].textContent, "Up to 06:00");
  const reads = h.reads.length;
  h.setNow("2026-03-30T04:00:00Z");
  h.refreshClocks();
  assert.equal(h.nodes[".today-label"].textContent, "Up to 22:00");
  assert.equal(h.reads.length, reads);
  assert.equal(h.writes.length, 0);
});

test("system controls highlight the module's mode when the device mode is missing", async () => {
  const h = harness({system: null, moduleSystem: "summer"});
  await h.render();
  assert.equal(h.nodes[".action-summer"].attributes["aria-pressed"], "true");
  assert.equal(h.nodes[".action-summer"].disabled, true);
});

test("away mode and return to schedule wait for reported status", async () => {
  const h = harness();
  assert.equal(h.nodes[".action-away"].attributes["aria-pressed"], "false");
  await h.nodes[".action-away"].click();
  assert.equal(h.writes[0].action, "away");
  assert.equal(h.nodes[".override-message"].dataset.state, "pending");
  assert.equal(h.nodes[".action-away"].attributes["aria-pressed"], "false");
  await h.timers.shift().callback();
  assert.equal(h.nodes[".action-away"].disabled, true);
  h.setAway(true);
  await h.timers.shift().callback();
  assert.equal(h.nodes[".mode-value"].textContent, "Away");
  assert.equal(h.nodes[".override-message"].dataset.state, "confirmed");
  assert.equal(h.nodes[".action-away"].attributes["aria-pressed"], "true");
  assert.equal(h.nodes[".action-away_resume"].hidden, false);
  await h.nodes[".action-away_resume"].click();
  assert.equal(h.writes[1].action, "away_resume");
  h.setAway(false);
  h.setManual(false);
  await h.timers.shift().callback();
  assert.equal(h.nodes[".mode-value"].textContent, "Schedule");
  assert.equal(h.nodes[".mode-chip"].classList["mode-schedule"], true);
  assert.equal(h.nodes[".mode-chip"].classList["mode-away"], false);
});

test("a failed refresh keeps previous dashboard data and reports a service problem", async () => {
  const h = harness();
  await h.render();
  const children = h.main.children;
  assert.match(h.updated.textContent, /^Checked /);
  h.failNextRead();
  await h.render();
  assert.equal(h.main.children, children);
  assert.equal(h.connection.hidden, false);
  assert.match(h.connection.textContent, /last available data.*not necessarily.*offline/);
  await h.render();
  assert.equal(h.connection.hidden, true);
  const refreshed = h.main.children;
  h.failNextRender();
  await h.render();
  assert.equal(h.main.children, refreshed);
  assert.equal(h.connection.hidden, false);
});

test("thermostat connection warning is based on reported reachability", async () => {
  const h = harness();
  await h.nodes[".plus"].click();
  h.setReported(21);
  h.setReachable(false);
  await h.timers.shift().callback();
  assert.match(h.nodes[".device-connection"].textContent, /Thermostat reported unreachable · Last seen /);
  assert.equal(h.nodes[".device-connection"].classList.unreachable, true);
  assert.equal(h.connection.hidden, true);
});

test("temperature and mode commands show feedback beside their own controls", async () => {
  const h = harness();
  await h.nodes[".plus"].click();
  assert.match(h.temperatureMessage.textContent, /Waiting/);
  assert.equal(h.modeMessage.textContent, "");
  h.setReported(21);
  await h.timers.shift().callback();
  await h.nodes[".action-summer"].click();
  assert.equal(h.temperatureMessage.textContent, "");
  assert.match(h.modeMessage.textContent, /Waiting/);
});

test("system modes and hot water boost are confirmed by fresh status", async () => {
  const h = harness();
  for (const [action, mode] of [["summer", "summer"], ["frost", "frostguard"], ["winter", "winter"]]) {
    await h.nodes[`.action-${action}`].click();
    assert.equal(h.writes.at(-1).action, action);
    await h.timers.shift().callback();
    assert.match(h.nodes[".override-message"].textContent, /Waiting/);
    h.setSystem(mode);
    h.setManual(false);
    await h.timers.shift().callback();
    assert.equal(h.nodes[`.action-${action}`].attributes["aria-pressed"], "true");
  }
  await h.nodes[".action-boost"].click();
  assert.equal(h.writes.at(-1).action, "boost_on");
  h.setBoost(true);
  await h.timers.pop().callback();
  assert.equal(h.nodes[".action-boost"].textContent, "Stop hot water boost");
  await h.nodes[".action-boost"].click();
  assert.equal(h.writes.at(-1).action, "boost_off");
  h.setBoost(false);
  await h.timers.pop().callback();
  assert.equal(h.nodes[".action-boost"].textContent, "Hot water boost");
  assert.equal(h.writes.length, 5);
});

test("summer mode hides the target on confirmation and restores it in winter", async () => {
  const h = harness();
  await h.nodes[".action-summer"].click();
  h.setSystem("summer");
  await h.timers.shift().callback();
  assert.match(h.nodes[".dial"].innerHTML, /TARGET –<\/text>/);
  assert.doesNotMatch(h.nodes[".dial"].innerHTML, /<circle/);
  assert.equal(h.nodes[".plus"].disabled, true);
  await h.nodes[".plus"].click();
  assert.equal(h.writes.length, 1);
  await h.nodes[".action-winter"].click();
  h.setSystem("winter");
  h.setManual(false);
  await h.timers.shift().callback();
  assert.match(h.nodes[".dial"].innerHTML, /TARGET 20\.5°<\/text>/);
  assert.equal(h.nodes[".plus"].disabled, false);
});

test("refresh in summer hides even a reported target without an unavailable warning", async () => {
  const h = harness({system: "summer", target: 20.5});
  await h.render();
  const dial = h.markup().match(/<div class="dial">([\s\S]*?)<\/div>/)[1];
  assert.match(dial, /TARGET –<\/text>/);
  assert.doesNotMatch(dial, /<circle/);
  assert.equal(h.nodes[".plus"].disabled, true);
  const missing = harness({system: "summer", target: null});
  await missing.render();
  assert.equal(missing.temperatureMessage.textContent, "");
  const winter = harness({target: null});
  assert.match(winter.temperatureMessage.textContent, /Current target unavailable/);
});

test("a rejected mode change reloads reported state without resending", async () => {
  const h = harness();
  h.setOutcome("rejected");
  await h.nodes[".action-summer"].click();
  assert.equal(h.nodes[".action-summer"].disabled, true);
  await h.timers.shift().callback();
  assert.equal(h.nodes[".action-winter"].attributes["aria-pressed"], "true");
  assert.match(h.nodes[".override-message"].textContent, /Target changed/);
  assert.equal(h.nodes[".override-message"].dataset.state, "error");
  assert.equal(h.nodes[".action-summer"].disabled, false);
  assert.equal(h.writes.length, 1);
});

test("return to schedule waits for manual override to end even if target is unchanged", async () => {
  const h = harness();
  await h.nodes[".plus"].click();
  h.setReported(21);
  await h.timers.shift().callback();
  assert.equal(h.nodes[".resume-schedule"].hidden, false);
  await h.nodes[".resume-schedule"].click();
  assert.equal(h.writes.length, 2);
  assert.equal(h.writes[1].action, "resume");
  assert.equal("duration_minutes" in h.writes[1], false);
  assert.equal(h.nodes[".resume-schedule"].disabled, true);
  await h.timers.shift().callback();
  assert.match(h.nodes[".override-message"].textContent, /Waiting.*schedule/);
  h.setManual(false);
  await h.timers.shift().callback();
  assert.equal(h.nodes[".override-message"].textContent, "Thermostat reports schedule mode. Updating the target automatically.");
  assert.equal(h.nodes[".mode-value"].textContent, "Schedule");
  assert.equal(h.nodes[".resume-schedule"].hidden, true);
  assert.equal(h.nodes[".plus"].disabled, false);
  assert.equal(h.writes.length, 2);
});

test("uncertain return to schedule waits for reported schedule mode", async () => {
  const h = harness();
  await h.nodes[".plus"].click();
  h.setReported(21);
  await h.timers.shift().callback();
  h.setOutcome("uncertain");
  await h.nodes[".resume-schedule"].click();
  await h.timers.shift().callback();
  assert.equal(h.nodes[".resume-schedule"].disabled, true);
  h.setManual(false);
  await h.timers.shift().callback();
  assert.equal(h.nodes[".override-message"].textContent, "Thermostat reports schedule mode. Updating the target automatically.");
  assert.equal(h.writes.length, 2);
});

test("refreshes a scheduled target that changes after schedule mode", async () => {
  const h = harness();
  await h.nodes[".plus"].click();
  h.setReported(21);
  await h.timers.shift().callback();
  await h.nodes[".resume-schedule"].click();
  h.setManual(false);
  await h.timers.shift().callback();
  assert.match(h.nodes[".dial"].innerHTML, /TARGET 21.0°/);
  const reads = h.reads.length;
  await h.render();
  assert.equal(h.reads.length, reads);
  await h.timers.shift().callback();
  h.setReported(18.5);
  await h.timers.shift().callback();
  assert.match(h.nodes[".dial"].innerHTML, /TARGET 18.5°/);
  assert.match(h.nodes[".override-message"].textContent, /target 18.5°C/);
  assert.equal(h.writes.length, 2);
  await h.nodes[".plus"].click();
  assert.equal(h.writes[2].expected_target, 18.5);
});

test("scheduled-target polling stops when a new override starts", async () => {
  const h = harness();
  await h.nodes[".plus"].click();
  h.setReported(21);
  await h.timers.shift().callback();
  await h.nodes[".resume-schedule"].click();
  h.setManual(false);
  await h.timers.shift().callback();
  const pendingPoll = h.timers.shift();
  const reads = h.reads.length;
  await h.nodes[".plus"].click();
  await pendingPoll.callback();
  assert.equal(h.reads.length, reads);
  assert.equal(h.writes.length, 3);
});

test("an in-flight scheduled-target read cannot overwrite a newer override", async () => {
  const h = harness();
  await h.nodes[".plus"].click();
  h.setReported(21);
  await h.timers.shift().callback();
  await h.nodes[".resume-schedule"].click();
  h.setManual(false);
  await h.timers.shift().callback();
  const release = h.holdNextRead();
  const poll = h.timers.shift().callback();
  await h.nodes[".plus"].click();
  release();
  await poll;
  assert.match(h.nodes[".override-message"].textContent, /Waiting.*thermostat/);
  assert.equal(h.nodes[".plus"].disabled, true);
  assert.equal(h.writes.length, 3);
});

test("scheduled-target refresh retries a failed read without another write", async () => {
  const h = harness();
  await h.nodes[".plus"].click();
  h.setReported(21);
  await h.timers.shift().callback();
  await h.nodes[".resume-schedule"].click();
  h.setManual(false);
  await h.timers.shift().callback();
  h.failNextRead();
  await h.timers.shift().callback();
  assert.match(h.nodes[".override-message"].textContent, /checking again automatically/);
  h.setReported(18.5);
  await h.timers.shift().callback();
  assert.match(h.nodes[".dial"].innerHTML, /TARGET 18.5°/);
  assert.equal(h.writes.length, 2);
});

test("a dashboard read started before an override cannot replace confirmed status", async () => {
  const h = harness();
  const release = h.holdNextRead();
  const render = h.render();
  await h.nodes[".plus"].click();
  h.setReported(21);
  await h.timers.shift().callback();
  release();
  await render;
  assert.equal(h.main.innerHTML, "existing dashboard");
  assert.match(h.nodes[".dial"].innerHTML, /TARGET 21.0°/);
});

test("waits for a fresh reported target without resending the command", async () => {
  const h = harness();
  await h.nodes[".plus"].click();
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].expected_target, 20.5);
  assert.equal(h.writes[0].action, "set");
  assert.equal("duration_minutes" in h.writes[0], false);
  assert.equal(h.nodes[".plus"].disabled, true);
  assert.match(h.nodes[".override-message"].textContent, /Waiting/);
  assert.equal(h.timers[0].delay, 2000);

  // The first fresh status may still contain the old target.
  await h.timers.shift().callback();
  assert.equal(h.reads[0].url, "/api/status?fresh=1");
  assert.equal(h.reads[0].options.cache, "no-store");
  assert.equal(h.nodes[".plus"].disabled, true);
  assert.equal(h.writes.length, 1);

  h.setReported(21);
  await h.timers.shift().callback();
  assert.match(h.nodes[".override-message"].textContent, /Thermostat reports 21.0°C/);
  assert.match(h.nodes[".dial"].innerHTML, /TARGET 21.0°/);
  assert.equal(h.nodes[".mode-value"].textContent, "Manual override");
  assert.equal(h.nodes[".mode-chip"].classList["mode-manual"], true);
  assert.equal(h.nodes[".mode-chip"].classList["mode-away"], false);
  assert.equal(h.nodes[".mode-chip"].classList["mode-schedule"], false);
  assert.equal(h.nodes[".resume-schedule"].hidden, false);
  assert.equal(h.nodes[".heating-label"].textContent, "🔥 Heating");
  assert.equal(h.nodes[".heating-chip"].classList["on-heat"], true);
  assert.equal(h.nodes[".plus"].disabled, false);
  assert.equal(h.writes.length, 1);
});

test("mode colours distinguish schedule, manual, away and unknown modes", () => {
  const {modeClass} = harness();
  assert.equal(modeClass({setpoint_manual: {setpoint_activate: false}, setpoint_away: {setpoint_activate: false}}), "mode-schedule");
  assert.equal(modeClass({setpoint: {setpoint_mode: "home"}}), "mode-schedule");
  assert.equal(modeClass({setpoint_manual: {setpoint_activate: true}}), "mode-manual");
  assert.equal(modeClass({setpoint: {setpoint_mode: "manual"}}), "mode-manual");
  assert.equal(modeClass({setpoint_away: {setpoint_activate: true}}), "mode-away");
  assert.equal(modeClass({setpoint_manual: {setpoint_activate: true}, setpoint_away: {setpoint_activate: true}}), "mode-mixed");
  assert.equal(modeClass({}), "");
});

test("return control and confirmation respect manual, away and missing flags", () => {
  const {canResume, scheduleReported, modeFor} = harness();
  assert.equal(canResume({setpoint_manual: {setpoint_activate: true}}), true);
  assert.equal(canResume({setpoint_manual: {setpoint_activate: true}, setpoint_away: {setpoint_activate: true}}), false);
  assert.equal(canResume({}), false);
  assert.equal(scheduleReported({setpoint_manual: {setpoint_activate: false}}), false);
  assert.equal(scheduleReported({setpoint_manual: {setpoint_activate: false}, setpoint_away: {setpoint_activate: false}}), true);
  assert.equal(scheduleReported({setpoint_manual: {setpoint_activate: true}, setpoint: {setpoint_mode: "home"}}), false);
  assert.equal(scheduleReported({setpoint: {setpoint_mode: "home"}}), true);
  assert.equal(modeFor({setpoint: {setpoint_mode: "home"}}), "Schedule");
});

test("updates the mode colour when fresh status reports away", async () => {
  const h = harness();
  await h.nodes[".plus"].click();
  h.setReported(21);
  h.setAway(true);
  await h.timers.shift().callback();
  assert.equal(h.nodes[".mode-value"].textContent, "Away");
  assert.equal(h.nodes[".mode-chip"].classList["mode-away"], true);
  assert.equal(h.nodes[".mode-chip"].classList["mode-manual"], false);
});

test("heating status uses boiler data and does not mistake missing or string values for idle", () => {
  const {heatingFor, dial} = harness();
  assert.equal(heatingFor({boiler_status: true}), true);
  assert.equal(heatingFor({boiler_status: false, therm_relay_cmd: 1}), false);
  assert.equal(heatingFor({therm_relay_cmd: 1}), true);
  assert.equal(heatingFor({therm_relay_cmd: 0}), false);
  assert.equal(heatingFor({therm_relay_cmd: "0"}), null);
  assert.equal(heatingFor({}), null);
  assert.doesNotMatch(dial(20, 21, null), /🔥|❄️/);
});

test("outdoor temperature appears below the heating icon and refreshes with status", async () => {
  const h = harness();
  assert.match(h.dial(20, 21, false, 0), /❄️.*OUTDOOR 0\.0°C/s);
  assert.match(h.dial(20, 21, true, null), /🔥.*OUTDOOR –/s);
  await h.nodes[".plus"].click();
  h.setReported(21);
  h.setOutdoor(-2.5);
  await h.timers.shift().callback();
  assert.match(h.nodes[".dial"].innerHTML, /🔥.*OUTDOOR -2\.5°C/s);
});

test("derives the mode from reported setpoint flags without guessing missing data", () => {
  const {modeFor} = harness();
  assert.equal(modeFor({setpoint_manual: {setpoint_activate: true}}), "Manual override");
  assert.equal(modeFor({setpoint_away: {setpoint_activate: true}}), "Away");
  assert.equal(modeFor({setpoint_manual: {setpoint_activate: true}, setpoint_away: {setpoint_activate: true}}), "Manual / Away");
  assert.equal(modeFor({setpoint_manual: {setpoint_activate: false}, setpoint_away: {setpoint_activate: false}}), "Schedule");
  assert.equal(modeFor({setpoint: {setpoint_mode: "manual"}}), "manual");
  assert.equal(modeFor({setpoint_manual: {setpoint_activate: false}}), "–");
});

test("after repeated stale readings checks continue without another write", async () => {
  const h = harness();
  await h.nodes[".plus"].click();
  for (let i = 0; i < 8; i++) await h.timers.shift().callback();
  assert.equal(h.timers[0].delay, 60000);
  assert.match(h.nodes[".override-message"].textContent, /Checking automatically/);
  assert.equal(h.nodes[".plus"].disabled, true);
  assert.equal(h.nodes[".minus"].disabled, true);
  assert.equal(h.writes.length, 1);
});

test("automatically updates once a later fresh read confirms the target", async () => {
  const h = harness();
  await h.nodes[".plus"].click();
  await h.timers.shift().callback();
  assert.equal(h.timers[0].delay, 4000);
  h.setReported(21);
  await h.timers.shift().callback();
  assert.match(h.nodes[".dial"].innerHTML, /TARGET 21.0°/);
  assert.equal(h.nodes[".plus"].disabled, false);
  assert.equal(h.writes.length, 1);
});

test("a rejected write automatically reloads the actual target", async () => {
  const h = harness();
  h.setOutcome("rejected");
  h.setReported(19.5);
  await h.nodes[".plus"].click();
  assert.equal(h.nodes[".plus"].disabled, true);
  await h.timers.shift().callback();
  assert.match(h.nodes[".override-message"].textContent, /Target changed.*19.5°C/);
  assert.match(h.nodes[".dial"].innerHTML, /TARGET 19.5°/);
  assert.equal(h.nodes[".plus"].disabled, false);
  assert.equal(h.writes.length, 1);
});

test("an uncertain write remains disabled until its target is reported", async () => {
  const h = harness();
  h.setOutcome("uncertain");
  await h.nodes[".plus"].click();
  await h.timers.shift().callback();
  assert.equal(h.nodes[".plus"].disabled, true);
  h.setReported(21);
  await h.timers.shift().callback();
  assert.match(h.nodes[".override-message"].textContent, /duration could not be confirmed/);
  assert.equal(h.nodes[".plus"].disabled, false);
  assert.equal(h.writes.length, 1);
});
