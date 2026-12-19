const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function history(fetch) {
  const context = vm.createContext({fetch});
  vm.runInContext(fs.readFileSync("history.js", "utf8") + ";globalThis.Hist = Hist;", context);
  return context.Hist;
}

test("loads temperatures and draws on/off percentages for each reported interval", async () => {
  const types = [];
  const hist = history(async url => {
    const type = new URL(url, "http://localhost").searchParams.get("type");
    types.push(type);
    const values = type.startsWith("temperature") ?
      [[20, 21], [20.5, 21], [21, 21], [21, 21]] :
      [[900, 900], [0, 1800], [1800, 0], [0, 0]];
    return {ok: true, json: async () => ({status: "ok", body: [{beg_time: 100, step_time: 1800, value: values}]})};
  });
  const data = await hist.loadChart("device", "module", 100, 7300, "30min");
  assert.deepEqual(types.sort(), ["sum_boiler_on,sum_boiler_off", "temperature,sp_temperature"]);
  const chart = hist.chart(data.points, data);
  assert.equal((chart.match(/class="activity-bar"/g) || []).length, 3);
  assert.match(chart, /Boiler on 50\.0%, off 50\.0%/);
  assert.match(chart, /Boiler on 0\.0%, off 100\.0%/);
  assert.match(chart, /Boiler on 100\.0%, off 0\.0%/);
  assert.match(chart, /may include hot water/);
  assert.match(chart, /viewBox="0 0 900 300"/);
  assert.match(chart, /<text x="861"[^>]*>100%<\/text>/);
  assert.match(chart, /<text x="861"[^>]*>0%<\/text>/);
  const bars = [...chart.matchAll(/<g class="activity-bar">([\s\S]*?)<\/g>/g)].map(m => m[1]);
  assert.match(bars[0], /height="133\.00" fill="var\(--activity\)"/);
  assert.match(bars[1], /height="0\.00" fill="var\(--activity\)"/);
  assert.match(bars[1], /height="2" fill="var\(--activity\)"/);
  assert.match(bars[2], /height="266\.00" fill="var\(--activity\)"/);
  assert.ok(chart.indexOf('class="activity-bar"') < chart.indexOf('<path d='));
  const hidden = hist.chart(data.points, {...data, showActivity: false});
  assert.doesNotMatch(hidden, /class="activity-bar"|>100%<\/text>|Heating activity/);
  assert.deepEqual([...hidden.matchAll(/<path d="([^"]*)"/g)].map(m => m[1]),
    [...chart.matchAll(/<path d="([^"]*)"/g)].map(m => m[1]));
  assert.match(chart, /class="activity-fill"/);
  const css = fs.readFileSync("style.css", "utf8");
  assert.match(css, /\.activity-fill\{[^}]*animation:activity-grow/);
  assert.match(css, /@keyframes activity-grow\{from\{transform:scaleY\(0\)\}to\{transform:scaleY\(1\)\}/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.activity-fill\{animation:none\}/);
});

test("history checkbox updates the current chart without reloading data", async () => {
  const elements = {
    mod: {value: "device|module"}, range: {value: "1"}, cust: {style: {}},
    chart: {}, info: {}, "show-activity": {checked: true},
  };
  let release, calls = 0;
  const data = {points: [{t: 100, temp: 20, sp: 21}], activity: []};
  const context = vm.createContext({
    document: {getElementById: id => elements[id]},
    location: {search: ""}, URLSearchParams,
    Hist: {scaleFor: () => ["30min"], loadChart: () => {
      calls++;
      return new Promise(resolve => { release = () => resolve(data); });
    }, chart: (points, options) => options.showActivity ? "visible" : "hidden"},
  });
  const html = fs.readFileSync("history.html", "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/init\(\);\s*$/, "");
  vm.runInContext(script + ";globalThis.go = go;", context);
  const loading = context.go();
  elements["show-activity"].checked = false;
  elements["show-activity"].onchange();
  release();
  await loading;
  assert.equal(elements.chart.innerHTML, "hidden");
  elements["show-activity"].checked = true;
  elements["show-activity"].onchange();
  assert.equal(elements.chart.innerHTML, "visible");
  assert.equal(calls, 1);
});

test("missing and invalid activity does not appear as off", () => {
  const hist = history();
  const chart = hist.chart([{t: 100, temp: 20, sp: 21}], {activity: [
    {t: 100, duration: 1800, on: null, off: 1800},
    {t: 1900, duration: 1800, on: 0, off: 0},
    {t: 3700, duration: 1800, on: -1, off: 1800},
  ]});
  assert.doesNotMatch(chart, /class="activity-bar"/);
  assert.match(chart, /No boiler activity data/);
});

test("temperature remains visible when activity history fails", async () => {
  const hist = history(async url => {
    const type = new URL(url, "http://localhost").searchParams.get("type");
    return type.startsWith("temperature") ?
      {ok: true, json: async () => ({status: "ok", body: [{beg_time: 100, value: [[20, 21]]}]})} :
      {ok: false, json: async () => ({error: "Activity <unavailable>"})};
  });
  const data = await hist.loadChart("device", "module", 100, 1900, "30min");
  const chart = hist.chart(data.points, data);
  assert.match(chart, /Boiler activity unavailable: Activity &lt;unavailable&gt;/);
  assert.match(chart, /Measured/);
  assert.doesNotMatch(chart, /class="activity-bar"/);
});

test("uses reported variable interval lengths for activity bars", async () => {
  const hist = history(async () => ({ok: true, json: async () => ({
    status: "ok", body: [{beg_time: 100, step_time: [1800, 3600], value: [[900, 900], [1200, 2400]]}],
  })}));
  const points = await hist.loadActivity("device", "module", 100, 5500, "30min");
  assert.deepEqual(Array.from(points, p => [p.t, p.duration]), [[100, 1800], [1900, 3600]]);
});
