import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { DEFAULT_SETTINGS } from "../src/types.ts";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@decky/api") {
      return {
        shortCircuit: true,
        url: "data:text/javascript," + encodeURIComponent("export const call = (...args) => globalThis.rpc(...args);"),
      };
    }
    return next(/^\.\.?\//.test(specifier) && !specifier.endsWith(".ts") ? specifier + ".ts" : specifier, context);
  },
});
const { SettingsStore } = await import("../src/settingsStore.ts");
hooks.deregister();

const flush = () => new Promise(resolve => setImmediate(resolve));

/** A backend that keeps settings like main.py and answers each request only when told to. */
function slowBackend(saved = {}) {
  const backend = { stored: { ...DEFAULT_SETTINGS, ...saved }, sent: [], waiting: [], busy: 0, mostBusy: 0 };
  globalThis.rpc = (name, patch) => new Promise(resolve => {
    backend.sent.push(patch === undefined ? [name] : [name, patch]);
    backend.mostBusy = Math.max(backend.mostBusy, ++backend.busy);
    backend.waiting.push(() => {
      backend.busy--;
      if (name === "save_settings") backend.stored = { ...backend.stored, ...patch };
      resolve({ ...backend.stored });
    });
  });
  backend.reply = async () => {
    await flush();
    backend.waiting.shift()();
    await flush();
  };
  return backend;
}

test("quick changes all stick when a reply arrives after a newer change", async () => {
  const backend = slowBackend();
  const store = new SettingsStore();
  const init = store.init();
  await backend.reply();
  await init;

  const shown = [];
  store.subscribe(settings => shown.push(settings));
  const first = store.setPatch({ showGenres: true });
  await flush();
  const second = store.setPatch({ reduceMotion: true });
  // The first reply predates the second change and must not undo it.
  await backend.reply();
  assert.equal(store.getSnapshot().reduceMotion, true);
  const third = store.setPatch({ splitWidth: 490 });
  await backend.reply();
  await backend.reply();
  await Promise.all([first, second, third]);

  for (const settings of [store.getSnapshot(), backend.stored]) {
    assert.equal(settings.showGenres, true);
    assert.equal(settings.reduceMotion, true);
    assert.equal(settings.splitWidth, 490);
  }
  // Only the changed keys go to the backend, one request at a time.
  assert.deepEqual(backend.sent, [
    ["get_settings"],
    ["save_settings", { showGenres: true }],
    ["save_settings", { reduceMotion: true }],
    ["save_settings", { splitWidth: 490 }],
  ]);
  assert.equal(backend.mostBusy, 1);
  assert.equal(backend.waiting.length, 0);
  // Listeners hear about each change once, and not again when the reply confirms it.
  assert.deepEqual(shown.map(s => [s.showGenres, s.reduceMotion, s.splitWidth]),
    [[false, false, 380], [true, false, 380], [true, true, 380], [true, true, 490]]);
});

test("changes made during a save are sent together in the next one", async () => {
  const backend = slowBackend();
  const store = new SettingsStore();
  const saves = [store.setPatch({ trailerVolume: 0.5 })];
  await flush();
  for (const trailerVolume of [0.55, 0.6, 0.65]) saves.push(store.setPatch({ trailerVolume, muteTrailer: false }));
  await backend.reply();
  await backend.reply();
  await Promise.all(saves);
  assert.deepEqual(backend.sent, [
    ["save_settings", { trailerVolume: 0.5 }],
    ["save_settings", { trailerVolume: 0.65, muteTrailer: false }],
  ]);
  assert.equal(store.getSnapshot().trailerVolume, 0.65);
});

test("a change made while the saved settings load keeps them", async () => {
  const backend = slowBackend({ hltbDisplay: "off", splitWidth: 500 });
  const store = new SettingsStore();
  const init = store.init();
  const save = store.setPatch({ showGenres: true });
  assert.equal(store.getSnapshot().showGenres, true);
  await backend.reply();
  // The loaded settings arrive without losing the change, which is saved next.
  assert.equal(store.getSnapshot().hltbDisplay, "off");
  assert.equal(store.getSnapshot().showGenres, true);
  await backend.reply();
  await Promise.all([init, save]);
  assert.deepEqual(backend.sent, [["get_settings"], ["save_settings", { showGenres: true }]]);
  assert.equal(backend.stored.hltbDisplay, "off");
  assert.equal(backend.stored.splitWidth, 500);
  assert.equal(backend.stored.showGenres, true);
});

test("the backend's answer replaces the shown value, and a failed request is sent again", async () => {
  let fail = true;
  const sent = [];
  let stored = { ...DEFAULT_SETTINGS };
  globalThis.rpc = async (name, patch) => {
    sent.push(patch);
    if (fail) throw new Error("Decky is restarting");
    // Like main.py, clamp a width outside 280-560.
    stored = { ...stored, ...patch, splitWidth: Math.min(560, patch.splitWidth ?? stored.splitWidth) };
    return { ...stored };
  };
  const store = new SettingsStore();
  await store.setPatch({ showGenres: true });
  assert.equal(store.getSnapshot().showGenres, true);
  fail = false;
  await store.setPatch({ splitWidth: 900 });
  assert.deepEqual(sent.at(-1), { showGenres: true, splitWidth: 900 });
  assert.equal(store.getSnapshot().showGenres, true);
  assert.equal(store.getSnapshot().splitWidth, 560);
});

test("a failed save is retried on its own, waiting longer after each failure", async () => {
  let failures = 2;
  const sent = [];
  let stored = { ...DEFAULT_SETTINGS };
  globalThis.rpc = async (name, patch) => {
    sent.push([Date.now(), patch]);
    if (failures-- > 0) throw new Error("Decky is restarting");
    stored = { ...stored, ...patch };
    return { ...stored };
  };
  const store = new SettingsStore({ baseMs: 20, maxMs: 1000 });
  await store.setPatch({ cacheLimitMB: 250 });
  assert.equal(store.getSnapshot().cacheLimitMB, 250);
  assert.equal(stored.cacheLimitMB, DEFAULT_SETTINGS.cacheLimitMB);
  // No other change is made, yet the backend gets the value.
  while (sent.length < 3) await new Promise(resolve => setTimeout(resolve, 5));
  await store.whenSettled();
  assert.equal(stored.cacheLimitMB, 250);
  assert.deepEqual(sent.map(([, patch]) => patch), Array(3).fill({ cacheLimitMB: 250 }));
  const [first, second, third] = sent.map(([time]) => time);
  assert.ok(second - first >= 15 && third - second >= 35, `retried after ${second - first} and ${third - second} ms`);
  // Once saved, nothing more is sent.
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(sent.length, 3);
});

test("aborting a preview wait releases it while the shared save is still in flight", async () => {
  const backend = slowBackend();
  const store = new SettingsStore();
  const init = store.init();
  await backend.reply();
  await init;
  const save = store.setPatch({ showGenres: true });
  await flush();
  const preview = new AbortController();
  const settled = [];
  const closed = store.whenSettled(preview.signal).then(() => settled.push("closed"));
  const active = store.whenSettled().then(() => settled.push("active"));
  preview.abort();
  await flush();
  assert.deepEqual(settled, ["closed"]);
  assert.equal(backend.busy, 1);
  await backend.reply();
  await Promise.all([save, closed, active]);
  assert.deepEqual(settled, ["closed", "active"]);
  assert.equal(backend.stored.showGenres, true);
});

test("a save that fails after stop cannot retry or send queued changes on restart", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = new SettingsStore();
  const late = Promise.withResolvers();
  const sent = [];
  globalThis.rpc = async (name, patch) => {
    if (name === "get_settings") return { ...DEFAULT_SETTINGS };
    sent.push(patch);
    if (sent.length === 1) return late.promise;
    return { ...DEFAULT_SETTINGS, ...patch };
  };
  const first = store.setPatch({ hltbNonSteam: true });
  await flush();
  const queued = store.setPatch({ showGenres: true });
  store.stop();
  const restarted = store.init();
  late.reject(new Error("Decky restarted"));
  await Promise.all([first, queued, restarted]);
  t.mock.timers.tick(30000);
  await flush();
  await store.setPatch({ reduceMotion: true });
  assert.deepEqual(sent, [{ hltbNonSteam: true }, { reduceMotion: true }]);
  assert.equal(store.getSnapshot().hltbNonSteam, false);
});

test("an unsaved opt-out warning survives closing the panel and clears only after a successful retry", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [patch, expected] of [
    [{ hltbNonSteam: false }, "shortcuts"],
    [{ hltbDisplay: "off" }, "hltb"],
    [{ showGenres: true }, "settings"],
  ]) {
    const store = new SettingsStore();
    const saved = { ...DEFAULT_SETTINGS, hltbNonSteam: true };
    const retry = Promise.withResolvers();
    let attempts = 0;
    globalThis.rpc = async name => {
      if (name === "get_settings") return saved;
      if (++attempts <= 2) return { ...saved, saveFailed: true };
      return retry.promise;
    };
    await store.init();
    const warnings = [];
    const listen = (_, warning) => warnings.push(warning);
    const close = store.subscribe(listen);
    assert.equal(warnings.at(-1), null);
    await store.setPatch(patch);
    assert.equal(warnings.at(-1), expected);
    close();
    warnings.length = 0;
    t.mock.timers.tick(1000);
    await flush();
    const unsubscribe = store.subscribe(listen);
    assert.deepEqual(warnings, [expected]);
    t.mock.timers.tick(2000);
    await flush();
    assert.equal(store.getSaveWarning(), expected);
    retry.resolve({ ...saved, ...patch });
    await flush();
    assert.deepEqual(warnings, [expected, null]);
    unsubscribe();
    store.stop();
  }
});

test("a permission wait ends when its save succeeds even if the next unrelated save fails", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = new SettingsStore();
  const permission = Promise.withResolvers();
  globalThis.rpc = async (name, patch) => {
    if (name === "get_settings") return { ...DEFAULT_SETTINGS, hltbDisplay: "off" };
    if ("hltbDisplay" in patch) return permission.promise;
    throw new Error("Disk full");
  };
  await store.init();
  const enable = store.setPatch({ hltbDisplay: "main" });
  await flush();
  const other = store.setPatch({ showGenres: true });
  const ready = [];
  void store.whenSettled(undefined, ["hltbDisplay"]).then(() => ready.push("time"));
  void store.whenSettled().then(() => ready.push("all"));
  await flush();
  assert.deepEqual(ready, []);
  permission.resolve({ ...DEFAULT_SETTINGS, hltbDisplay: "main" });
  await Promise.all([enable, other]);
  await flush();
  assert.deepEqual(ready, ["time"]);
  store.stop();
});
