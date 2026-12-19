const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function harness(responses) {
  const elements = Object.fromEntries(
    ["USERNAME", "PASSWORD", "CLIENT_ID", "CLIENT_SECRET", "pw", "cs", "saved", "res"]
      .map(id => [id, {value: "", textContent: "", innerHTML: ""}]));
  const calls = [];
  const context = vm.createContext({
    document: {getElementById: id => elements[id]},
    fetch: async (url, options) => {
      calls.push({url, options});
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return {ok: response.ok, json: async () => response.body};
    },
  });
  const script = fs.readFileSync("setup.html", "utf8")
    .match(/<script>([\s\S]*?)<\/script>/)[1].replace(/loadConfig\(\);\s*$/, "");
  vm.runInContext(`${script};globalThis.load=loadConfig;globalThis.saveSettings=save;globalThis.runTest=test`, context);
  return {elements, calls, context};
}

test("custom client setup retains its saved secret and surfaces failed saves", async () => {
  const h = harness([
    {ok: true, body: {USERNAME: "user", PASSWORD: true, CLIENT_ID: "custom", CLIENT_SECRET: true, CUSTOM_CLIENT: true}},
    {ok: false, body: {error: "Could not save"}},
  ]);
  await h.context.load();
  assert.equal(h.elements.CLIENT_ID.value, "custom");
  assert.match(h.elements.cs.textContent, /saved/);
  h.elements.PASSWORD.value = "unsaved";
  await h.context.saveSettings();
  assert.match(h.elements.saved.textContent, /Could not save/);
  assert.equal(h.elements.PASSWORD.value, "unsaved");
  assert.equal(h.calls[1].options.headers["Content-Type"], "application/json");
});

test("setup reports connection errors instead of remaining stuck", async () => {
  const h = harness([new Error("Network unavailable")]);
  await h.context.runTest();
  assert.match(h.elements.res.textContent, /Network unavailable/);
  assert.equal(h.calls[0].options.headers["Content-Type"], "application/json");
});
