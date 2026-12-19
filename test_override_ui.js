const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function harness() {
  const html = fs.readFileSync("index.html", "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/render\(\);setInterval\(render,300000\);/, "");
  const timers = [], writes = [], reads = [];
  let reported = 20.5, outdoor = 7.5, outcome = "ok", away = false, manual = true,
    system = "winter", boost = false, readGate = null, failRead = false;
  const element = () => ({
    disabled: false, hidden: true, textContent: "", innerHTML: "", value: "",
    addEventListener(event, callback) { this[event] = callback; },
    add() {},
  });

  const nodes = {".minus": element(), ".plus": element(), ".resume-schedule": element(),
    ".override-message": element(), ".dial": element(), ".mode-value": element(),
    ".system-value": element(), ".action-away": element(), ".action-away_resume": element(),
    ".action-winter": element(), ".action-summer": element(), ".action-frost": element(), ".action-boost": element(),
    ".heating-label": element(), ".heating-chip": {...element(), classList: {toggle(name, value) { this[name] = value; }}},
    ".mode-chip": {...element(), classList: {toggle(name, value) { this[name] = value; }}}};
  const controls = {querySelector: selector => nodes[selector]};
  const card = {isConnected: true, querySelector: selector => selector === ".override" ? controls : nodes[selector]};
  const main = {innerHTML: "existing dashboard", append(...children) { this.children = children; }};
  const mini = element(), historyCalls = [];
  const historyCard = {querySelector: selector => selector === ".mini" ? mini : null};
  const document = {
    getElementById: id => id === "m" ? main : element(),
    createElement() {
      return {set innerHTML(html) {
        this.children = [...html.matchAll(/<(?:div|details) class="card(?: [^"]*)?"[^>]*>(?:<h3[^>]*>)?([^<]*)/g)]
          .map(match => match[0].includes("thermostat-card") ? card :
            match[1].includes("Last 24 h") ? historyCard : {});
      }};
    },
  };
  const context = vm.createContext({
    document, Hist: {loadChart: (...args) => { historyCalls.push(args); return Promise.resolve({points: [], activity: []}); },
      chart: () => "<svg>history chart</svg>"},
    Option: class {}, confirm: () => { throw new Error("Unexpected confirmation"); },
    setTimeout: (callback, delay) => timers.push({callback, delay}),
    fetch: async (url, options) => {
      if (url === "/api/override") {
        writes.push(JSON.parse(options.body));
        if (outcome === "uncertain") throw new Error("Connection lost");
        if (outcome === "rejected") return {ok: false, status: 409, json: async () => ({error: "Target changed"})};
        const request = writes[writes.length - 1];
        return {ok: true, json: async () => request.action === "set" ?
          ({ok: true, target: 21, endtime: 2000000000}) : ({ok: true, action: request.action})};
      }
      reads.push({url, options});
      if (failRead) { failRead = false; throw new Error("Connection lost"); }
      const data = {status: "ok", body: {devices: [
        {_id: "d", system_mode: system, setpoint_hwb: {setpoint_activate: boost},
          outdoor_temperature: {te: outdoor}, modules: [{_id: "m", boiler_status: true, measured: {temperature: 20, setpoint_temp: reported},
          setpoint_manual: {setpoint_activate: manual && !away}, setpoint_away: {setpoint_activate: away}}]},
      ]}};
      if (readGate) { const gate = readGate; readGate = null; await gate; }
      return {ok: true, json: async () => data};
    },
  });
  vm.runInContext(`${script};globalThis.setup=setupOverride;globalThis.modeFor=modeFor;globalThis.modeClass=modeClass;globalThis.heatingFor=heatingFor;globalThis.dial=dial;globalThis.canResume=canResume;globalThis.scheduleReported=scheduleReported;globalThis.renderDashboard=render;globalThis.renderHelp=help`, context);
  context.setup(card, {_id: "d", system_mode: system, setpoint_hwb: {setpoint_activate: boost}, setpoint_default_duration: 120},
    {_id: "m", measured: {setpoint_temp: 20.5}, setpoint_away: {setpoint_activate: false}});
  return {nodes, timers, writes, reads, main, mini, historyCalls, render: context.renderDashboard, help: context.renderHelp, modeFor: context.modeFor, modeClass: context.modeClass, heatingFor: context.heatingFor, dial: context.dial, canResume: context.canResume, scheduleReported: context.scheduleReported, setReported(value) { reported = value; },
    holdNextRead() { let release; readGate = new Promise(resolve => { release = resolve; }); return release; },
    failNextRead() { failRead = true; },
    setOutcome(value) { outcome = value; }, setAway(value) { away = value; }, setManual(value) { manual = value; },
    setOutdoor(value) { outdoor = value; }, setSystem(value) { system = value; }, setBoost(value) { boost = value; }};
}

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
  assert.match(fs.readFileSync("index.html", "utf8"), /<a href="\/program">Program<\/a>/);
});

test("away mode and return to schedule wait for reported status", async () => {
  const h = harness();
  await h.nodes[".action-away"].click();
  assert.equal(h.writes[0].action, "away");
  await h.timers.shift().callback();
  assert.equal(h.nodes[".action-away"].disabled, true);
  h.setAway(true);
  await h.timers.shift().callback();
  assert.equal(h.nodes[".mode-value"].textContent, "Away");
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
    assert.equal(h.nodes[".system-value"].textContent, mode);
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

test("a rejected mode change reloads reported state without resending", async () => {
  const h = harness();
  h.setOutcome("rejected");
  await h.nodes[".action-summer"].click();
  assert.equal(h.nodes[".action-summer"].disabled, true);
  await h.timers.shift().callback();
  assert.equal(h.nodes[".system-value"].textContent, "winter");
  assert.match(h.nodes[".override-message"].textContent, /Target changed/);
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
