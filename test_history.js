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
  assert.equal((chart.match(/class="activity-bar chart-sample"/g) || []).length, 3);
  assert.match(chart, /Heating on 50\.0%, off 50\.0%/);
  assert.match(chart, /Heating on 0\.0%, off 100\.0%/);
  assert.match(chart, /Heating on 100\.0%, off 0\.0%/);
  assert.match(chart, /may include hot water/);
  assert.match(chart, /viewBox="0 0 900 360"/);
  assert.match(chart, /<text x="861"[^>]*>100%<\/text>/);
  assert.match(chart, /<text x="861"[^>]*>0%<\/text>/);
  const bars = [...chart.matchAll(/<g class="activity-bar chart-sample"[^>]*>([\s\S]*?)<\/g>/g)].map(m => m[1]);
  assert.match(bars[0], /height="133\.00" fill="var\(--activity\)"/);
  assert.match(bars[1], /height="0\.00" fill="var\(--activity\)"/);
  assert.match(bars[1], /height="2" fill="var\(--activity\)"/);
  assert.match(bars[2], /height="266\.00" fill="var\(--activity\)"/);
  assert.ok(chart.indexOf('class="activity-bar chart-sample"') < chart.indexOf('<path d='));
  const hidden = hist.chart(data.points, {...data, showActivity: false});
  assert.doesNotMatch(hidden, /class="activity-bar chart-sample"|>100%<\/text>/);
  assert.match(hidden, /data-series="showActivity" aria-pressed="false"/);
  assert.deepEqual([...hidden.matchAll(/<path d="([^"]*)"/g)].map(m => m[1]),
    [...chart.matchAll(/<path d="([^"]*)"/g)].map(m => m[1]));
  assert.match(chart, /class="activity-fill"/);
  const css = fs.readFileSync("style.css", "utf8");
  assert.match(css, /\.activity-fill\{[^}]*animation:activity-grow/);
  assert.match(css, /@keyframes activity-grow\{from\{transform:scaleY\(0\)\}to\{transform:scaleY\(1\)\}/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.activity-fill\{animation:none\}/);
});

test("history charts angle all time labels by 45 degrees", () => {
  const hist = history();
  for (const options of [{}, {h: 200}]) {
    const chart = hist.chart([{t: 100, temp: 20}, {t: 3700, temp: 21}], options);
    const labels = [...chart.matchAll(/<text transform="translate\([\d.]+ ([\d.]+)\) rotate\(-45\)" text-anchor="end"[^>]*>[^<]+<\/text>/g)];
    assert.equal(labels.length, 6);
    assert.ok(labels.every(label => Number(label[1]) < (options.h || 300) + 60));
  }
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
    }, mount: (container, data, options) => {
      container.innerHTML = options.showActivity ? "visible" : "hidden";
      container.toggle = options.onToggle;
    }},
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
  elements.chart.toggle("showActivity", false);
  assert.equal(elements["show-activity"].checked, false);
  assert.equal(calls, 1);
});

test("six-hour preset automatically loads the last six hours", async () => {
  const html = fs.readFileSync("history.html", "utf8");
  const option = html.match(/<option value="([^"]+)">Last 6 hours[^<]*<\/option>/);
  assert.ok(option);
  const elements = {
    mod: {value: "device|module"}, range: {value: option[1]}, cust: {hidden: false},
    chart: {}, info: {}, "show-activity": {checked: true},
  };
  const calls = [];
  const context = vm.createContext({
    document: {getElementById: id => elements[id]},
    location: {search: ""}, URLSearchParams,
    Hist: {scaleFor: history().scaleFor, loadChart: (...args) => { calls.push(args); return Promise.resolve({points: []}); },
      mount: () => {}},
  });
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/init\(\);\s*$/, "");
  vm.runInContext(script, context);
  elements.range.onchange();
  assert.equal(elements.cust.hidden, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][3] - calls[0][2], 6 * 3600);
  assert.equal(calls[0][4], "max");
  assert.match(elements.info.textContent, /raw.*timing varies/);
});

test("period labels reflect the resolution used for each preset", () => {
  const html = fs.readFileSync("history.html", "utf8");
  const options = [...html.matchAll(/<option value="([^"]+)"(?: selected)?>([^<]+)<\/option>/g)];
  const scales = {max: /raw.*10 min.*varies/, "30min": /30 min/, "3hours": /3 h/, "1day": /1 day/, "1week": /1 week/};
  for (const [, value, label] of options) {
    if (value === "custom") assert.match(label, /depends on dates/);
    else assert.match(label, scales[history().scaleFor(Number(value) * 86400)[0]]);
  }
  assert.equal(options.length, 9);
});

test("raw history uses sample timestamps and reported preceding boiler intervals", async () => {
  const urls = [];
  const hist = history(async url => {
    const params = new URL(url, "http://localhost").searchParams;
    urls.push(params);
    const body = params.get("type") === "temperature,sp_temperature" ?
      {"1000": [20, 21], "1600": [20.5, 21], "4000": [21, 21]} :
      {"1000": [300, 300], "1600": [600, 0], "4000": [0, 600]};
    return {ok: true, json: async () => ({status: "ok", body})};
  });
  const data = await hist.loadChart("device", "module", 1000, 4000, "max");
  assert.deepEqual(urls.map(params => params.get("type")).sort(), ["boileron,boileroff", "temperature,sp_temperature"]);
  assert.ok(urls.every(params => params.get("scale") === "max"));
  assert.deepEqual(Array.from(data.points, p => p.t), [1000, 1600, 4000]);
  assert.deepEqual(Array.from(data.activity, p => [p.t, p.duration]), [[400, 600], [1000, 600], [3400, 600]]);
  const chart = hist.chart(data.points, data);
  assert.match(chart, /Measured 20°C · Target 21°C\nHeating activity 50\.0%/);
  assert.match(chart, /Measured 20\.5°C · Target 21°C\nHeating activity 100\.0%/);
});

test("raw history reports malformed and truncated responses", async () => {
  const malformed = history(async () => ({ok: true, json: async () => ({status: "ok", body: {bad: [20, 21]}})}));
  await assert.rejects(malformed.load("d", "m", 0, 4000, "max"), /Unexpected raw history/);
  const full = Object.fromEntries(Array.from({length: 1024}, (_, i) => [i + 1, [20, 21]]));
  const truncated = history(async () => ({ok: true, json: async () => ({status: "ok", body: full})}));
  await assert.rejects(truncated.load("d", "m", 0, 4000, "max"), /Too many raw measurements/);
});

test("raw temperatures remain visible when boiler data is unavailable", async () => {
  const hist = history(async url => {
    const type = new URL(url, "http://localhost").searchParams.get("type");
    return type.startsWith("temperature") ?
      {ok: true, json: async () => ({status: "ok", body: {"1000": [20, 21]}})} :
      {ok: false, json: async () => ({error: "Boiler data unavailable"})};
  });
  const data = await hist.loadChart("d", "m", 0, 2000, "max");
  assert.equal(data.points.length, 1);
  assert.equal(data.activity.length, 0);
  assert.match(hist.chart(data.points, data), /Boiler activity unavailable: Boiler data unavailable/);
});

test("history graph timestamps omit seconds", () => {
  const t = Date.UTC(2026, 11, 20, 12, 34, 56) / 1000;
  const chart = history().chart([{t, temp: 20, sp: 21}, {t: t + 600, temp: 20, sp: 21}],
    {activity: [{t, duration: 600, on: 300, off: 300}]});
  const minute = new Date(t * 1000).toLocaleString([], {year:"numeric", month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit"});
  const withSeconds = new Date(t * 1000).toLocaleString();
  assert.ok(chart.includes(minute));
  assert.ok(!chart.includes(withSeconds));
});

test("preset ranges load automatically while custom dates wait for apply", async () => {
  const elements = {
    mod: {value: "device|module"}, range: {value: "1"}, cust: {hidden: true},
    d1: {value: ""}, d2: {value: ""}, chart: {}, info: {}, "show-activity": {checked: true},
  };
  const calls = [];
  const context = vm.createContext({
    document: {getElementById: id => elements[id]},
    location: {search: ""}, URLSearchParams,
    Hist: {scaleFor: () => ["30min"], loadChart: (...args) => new Promise(resolve => calls.push({args, resolve})),
      mount: container => { container.innerHTML = "loaded chart"; }},
  });
  const html = fs.readFileSync("history.html", "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/init\(\);\s*$/, "");
  vm.runInContext(script + ";globalThis.go = go;", context);
  elements.range.value = "7";
  elements.range.onchange();
  assert.equal(calls.length, 1);
  elements.range.value = "custom";
  elements.range.onchange();
  assert.equal(elements.cust.hidden, false);
  calls[0].resolve({points: []});
  await Promise.resolve();
  await Promise.resolve();
  assert.notEqual(elements.chart.innerHTML, "loaded chart");
  elements.d1.value = "2026-03-29";
  elements.d2.value = "2026-03-28";
  await context.go();
  assert.match(elements.info.textContent, /end date on or after/);
  assert.equal(calls.length, 1);
  elements.d2.value = "2026-03-29";
  elements.mod.value = "other|module";
  elements.mod.onchange();
  assert.equal(calls.length, 1);
  const loading = context.go();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].args[2], new Date("2026-03-29T00:00:00").getTime() / 1000);
  assert.equal(calls[1].args[3], new Date("2026-03-30T00:00:00").getTime() / 1000 - 1);
  calls[1].resolve({points: []});
  await loading;
  assert.equal(elements.chart.innerHTML, "loaded chart");
  elements.mod.value = "device|module";
  elements.mod.onchange();
  assert.equal(calls.length, 3);
  calls[2].resolve({points: []});
  elements.range.value = "30";
  elements.range.onchange();
  assert.equal(elements.cust.hidden, true);
  assert.equal(calls.length, 4);
  calls[3].resolve({points: []});
});

test("missing and invalid activity does not appear as off", () => {
  const hist = history();
  const chart = hist.chart([{t: 100, temp: 20, sp: 21}], {activity: [
    {t: 100, duration: 1800, on: null, off: 1800},
    {t: 1900, duration: 1800, on: 0, off: 0},
    {t: 3700, duration: 1800, on: -1, off: 1800},
  ]});
  assert.doesNotMatch(chart, /class="activity-bar chart-sample"/);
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
  assert.doesNotMatch(chart, /class="activity-bar chart-sample"/);
});

test("legend toggles graph series without refetching and exposes aligned hover values", () => {
  const hist = history();
  const data = {points: [{t: 100, temp: 20, sp: 21}], activity: [{t: 100, duration: 1800, on: 900, off: 900}]};
  let buttons = [], samples = [], readout;
  const container = {
    set innerHTML(html) {
      this.html = html;
      buttons = [...html.matchAll(/data-series="([^"]+)" aria-pressed="([^"]+)"/g)].map(m => ({
        dataset: {series: m[1]}, pressed: m[2], addEventListener(event, fn) { this[event] = fn; }, focus() { this.focused = true; },
      }));
      samples = [...html.matchAll(/class="chart-sample"[^>]*>[\s\S]*?<title>([\s\S]*?)<\/title>/g)].map(m => ({
        querySelector: () => ({textContent: m[1]}), addEventListener(event, fn) { this[event] = fn; },
      }));
      readout = {textContent: ""};
    },
    querySelectorAll(selector) { return selector === ".legend-toggle" ? buttons : samples; },
    querySelector(selector) {
      if (selector === ".history-readout") return readout;
      return buttons.find(button => selector === `[data-series="${button.dataset.series}"]`);
    },
  };
  const changes = [];
  hist.mount(container, data, {onToggle: (key, value) => changes.push([key, value])});
  assert.match(container.html, /Measured 20°C · Target 21°C\nHeating activity 50\.0%/);
  samples[0].mouseenter();
  assert.match(readout.textContent, /Heating activity 50\.0%/);
  buttons.find(b => b.dataset.series === "showTarget").click();
  assert.doesNotMatch(container.html, /stroke-dasharray="5 4"/);
  assert.equal(buttons.find(b => b.dataset.series === "showTarget").focused, true);
  assert.match(container.html, /class="activity-fill no-animation"/);
  buttons.find(b => b.dataset.series === "showActivity").click();
  assert.doesNotMatch(container.html, /class="activity-bar chart-sample"/);
  assert.deepEqual(changes, [["showTarget", false], ["showActivity", false]]);
});

test("uses reported variable interval lengths for activity bars", async () => {
  const hist = history(async () => ({ok: true, json: async () => ({
    status: "ok", body: [{beg_time: 100, step_time: [1800, 3600], value: [[900, 900], [1200, 2400]]}],
  })}));
  const points = await hist.loadActivity("device", "module", 100, 5500, "30min");
  assert.deepEqual(Array.from(points, p => [p.t, p.duration]), [[100, 1800], [1900, 3600]]);
});

test("pagination advances by the last reported interval rather than the nominal scale", async () => {
  const begins = [];
  const hist = history(async url => {
    const begin = Number(new URL(url, "http://localhost").searchParams.get("date_begin"));
    begins.push(begin);
    const body = begins.length === 1 ?
      [{beg_time: 100, step_time: 900, value: Array.from({length: 1000}, () => [1, 1])}] :
      [{beg_time: begin, step_time: 900, value: [[1, 1]]}];
    return {ok: true, json: async () => ({status: "ok", body})};
  });
  const points = await hist.loadActivity("device", "module", 100, 901000, "30min");
  assert.deepEqual(begins, [100, 900100]);
  assert.equal(points.length, 1001);
});
