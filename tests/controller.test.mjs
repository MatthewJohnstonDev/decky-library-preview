import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Exercise the real controller with a fake Steam window and deterministic timers.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    const mocks = {
      "@decky/api": "export const call = (...args) => globalThis.rpc(...args);",
      "@decky/ui": `
        export const findSP = () => globalThis.window, getFocusNavController = () => null;
        export const Navigation = {}, Router = {}, footerClasses = {}, searchBarClasses = {},
          gamepadLibraryClasses = {}, gamepadTabbedPageClasses = {};
      `,
    };
    if (mocks[specifier]) {
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mocks[specifier]) };
    }
    return next(/^\.\.?\//.test(specifier) && !specifier.endsWith(".ts")
      ? specifier + ".ts" : specifier, context);
  },
});
const { previewController: controller } = await import("../src/previewController.ts");
const { installedGameIds } = await import("../src/utils/steamClient.ts");
const { settingsStore } = await import("../src/settingsStore.ts");
hooks.deregister();

const flush = () => new Promise(resolve => setImmediate(resolve));
const state = () => controller.getState();

async function setup(t, settings = {}) {
  const events = {};
  const timers = new Map();
  const intervals = new Map();
  const calls = [];
  const counts = { artwork: 0, overview: 0, rect: 0, chrome: 0, modal: 0, achievements: 0 };
  let raf, observer;
  const element = () => ({
    nodeType: 1, tagName: "DIV", isConnected: true,
    classList: { add() {}, remove() {}, contains: () => false },
    style: { getPropertyValue: () => "", setProperty() {}, removeProperty() {} },
    contains: () => false, appendChild() {}, remove() {}, closest: () => null,
    getBoundingClientRect() { counts.rect++; return { width: 120, height: 180 }; },
    querySelector: () => ({ getAttribute: () => "card.jpg" }),
    getAttribute(key) { return key === "data-appid" ? String(this.appId) : null; },
  });
  const card = { ...element(), appId: 42 };
  const doc = {
    activeElement: card, body: element(), head: element(), documentElement: element(),
    createElement: () => ({ ...element(), ownerDocument: doc }), getElementById: () => null,
    querySelectorAll(q) {
      if (q.includes("Modal")) counts.modal++;
      if (q.includes("BasicFooter")) counts.chrome++;
      return [];
    },
    addEventListener(key, fn) { events[key] = fn; },
    removeEventListener() {},
  };
  const win = globalThis.window = {
    document: doc, location: { pathname: "/library" }, innerWidth: 1280, innerHeight: 800,
    addEventListener: doc.addEventListener, removeEventListener() {},
    requestAnimationFrame(fn) { raf = fn; return 1; },
    cancelAnimationFrame() { raf = undefined; },
    setTimeout(fn, delay) { timers.set(delay, fn); return delay; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(fn, delay) { intervals.set(delay, fn); return delay; },
    clearInterval(id) { intervals.delete(id); },
  };
  globalThis.MutationObserver = class {
    constructor(fn) { this.fn = fn; }
    observe() { observer = this.fn; }
    disconnect() { observer = undefined; }
  };
  globalThis.appStore = {
    GetAppOverviewByAppID(id) { counts.overview++; return { display_name: "Game " + id }; },
    GetCustomHeroImageURLs() { counts.artwork++; return []; },
  };
  globalThis.appDetailsStore = {
    GetAchievements() { counts.achievements++; return { nAchieved: 1, nTotal: 2 }; },
  };
  const api = {
    get_settings: () => ({}),
    save_settings: patch => patch,
    get_preview_details: appId => ({ appId, status: "ok", title: "Game " + appId }),
    get_preview_extra: () => ({}),
    get_header_art: () => null,
  };
  globalThis.rpc = async (name, ...args) => {
    calls.push([name, ...args]);
    return api[name](...args);
  };
  const frame = () => { const run = raf; raf = undefined; run?.(); };
  t.after(() => {
    controller.stop();
    controller.clearMemoryCache();
    for (const key of ["window", "MutationObserver", "appStore", "appDetailsStore", "rpc", "SteamUIStore"]) {
      delete globalThis[key];
    }
  });
  await settingsStore.init();
  await settingsStore.setPatch({
    enabled: true, playbackMode: "automatic", hltbDisplay: "off", showAchievements: false, showCompatibilityBadges: false,
    showTriggerPrompt: true, ...settings,
  });
  controller.start();
  frame();
  return {
    api, counts, card, frame, calls, win, events, timers,
    mutate(target) { observer?.([{ type: "childList", target, addedNodes: [] }]); frame(); },
    toggle() { events.vgp_onbuttondown({ detail: { button: 16 }, preventDefault() {}, stopPropagation() {} }); },
    tick(delay) { intervals.get(delay)(); },
    advance(delay) { const run = timers.get(delay); timers.delete(delay); run(); },
  };
}

test("installed game discovery excludes tools, shortcuts, duplicates and remote-only games", async t => {
  await setup(t);
  const game = { appid: 42, app_type: 1, local_per_client_data: { installed: true } };
  globalThis.appStore.allApps = [game, game, { ...game, appid: 1, app_type: 4 },
    { ...game, appid: 3, BIsModOrShortcut: () => true }, { ...game, appid: 4, local_per_client_data: {} }];
  assert.deepEqual(installedGameIds(), [42]);
});

test("on-demand buttons only capture available actions and reset on a new card", async t => {
  const { api, events, toggle, card, mutate, advance } = await setup(t, { playbackMode: "on_demand" });
  api.get_preview_details = appId => ({ appId, status: "ok", trailer: appId === 42 ? {mp4Url: "a"} : null });
  const press = button => {
    let consumed = false;
    events.vgp_onbuttondown({ detail: {button}, preventDefault() { consumed = true; }, stopPropagation() {} });
    return consumed;
  };
  toggle();
  await flush();
  assert.equal(press(4), false);
  assert.equal(press(15), true);
  assert.equal(state().activeMediaCycleIndex, 1);
  assert.equal(press(4), true);
  card.appId = 43;
  mutate(card);
  advance(180);
  await flush();
  assert.equal(state().activeMediaCycleIndex, 0);
  assert.equal(press(4), false);
  assert.equal(press(15), false);
});

test("offline browsing uses cache-only requests and refreshes the active card on reconnect", async t => {
  const { api, calls, events, win, toggle } = await setup(t, { hltbDisplay: "main" });
  win.navigator = { onLine: false };
  events.offline();
  api.get_preview_details = (appId, allowStale, cacheOnly) => ({
    appId, status: "ok", title: cacheOnly ? "Cached" : "Updated", stale: cacheOnly,
  });
  api.get_hltb_time = () => ({ status: "not_found" });
  api.get_header_art = () => "data:image/jpeg;base64,AA==";
  toggle();
  await flush();
  assert.equal(state().activePreview.title, "Cached");
  assert.equal(state().cachedHeader, "data:image/jpeg;base64,AA==");
  assert.equal(calls.some(c => c[0] === "get_preview_extra"), false);
  for (const name of ["get_hltb_time", "get_header_art", "get_preview_details"]) {
    assert.equal(calls.find(c => c[0] === name)?.at(-1), true);
  }
  win.navigator.onLine = true;
  events.online();
  await flush();
  assert.equal(state().activePreview.title, "Updated");
  assert.equal(state().offline, false);
});

test("unrelated changes, disabled features and blocked routes avoid unnecessary work", async t => {
  const { counts, win, events, mutate, toggle, calls, frame } = await setup(t);
  assert.equal(state().focusedPrompt.title, "Game 42");
  assert.equal(counts.artwork, 0);
  const initial = { ...counts };
  for (let i = 0; i < 100; i++) mutate(win.document.body);
  assert.deepEqual(counts, initial);
  toggle();
  await flush();
  assert.equal(counts.artwork, 1);
  assert.equal(counts.achievements, 0);
  assert.equal(calls.some(call => call.includes("protondb")), false);
  assert.equal(counts.chrome, 1);
  const open = { ...counts };
  for (let i = 0; i < 100; i++) mutate(win.document.body);
  assert.deepEqual(counts, open);
  events.resize();
  assert.equal(counts.chrome, 1);
  win.innerWidth = 1920;
  events.resize();
  assert.equal(counts.chrome, 2);
  win.location.pathname = "/store";
  events.popstate();
  frame();
  assert.equal(state().sessionOpen, false);
  const blocked = { ...counts };
  events.vgp_ondirection();
  frame();
  assert.deepEqual(counts, blocked);
  await settingsStore.setPatch({ enabled: false });
  win.location.pathname = "/library";
  events.vgp_ondirection();
  frame();
  assert.deepEqual(counts, blocked);
});

test("Library tab changes keep the preview open and R3 usable with focus on the tab header", async t => {
  const { win, events, card, toggle, frame, advance } = await setup(t);
  toggle();
  await flush();
  card.isConnected = false;
  const tab = { ...card, isConnected: true, closest: () => tab };
  win.document.activeElement = tab;
  win.location.pathname = "/library/installed";
  events.popstate();
  frame();
  assert.equal(state().sessionOpen, true);
  assert.equal(state().activePreview.appId, 42);

  const next = { ...card, isConnected: true, appId: 43,
    classList: { contains: name => name === "gpfocus" } };
  const hidden = { ...next, appId: 42,
    closest: selector => selector.includes("aria-hidden") ? hidden : null };
  win.document.querySelectorAll = selector => selector === ".gpfocus" ? [tab, next, hidden] : [];
  events.vgp_ondirection();
  frame();
  advance(180);
  await flush();
  assert.equal(state().activePreview.appId, 43);
  toggle();
  assert.equal(state().sessionOpen, false);
  toggle();
  assert.equal(state().activeTarget.appId, 43);

  win.location.pathname = "/library/home";
  events.popstate();
  frame();
  assert.equal(state().sessionOpen, false);
});

test("recycled cards debounce playback and ignore late metadata after switching", async t => {
  const { toggle, api, card, mutate, timers, advance } = await setup(t, { showCompatibilityBadges: true });
  const slow = Promise.withResolvers();
  api.get_preview_extra = (id, kind) => {
    if (kind === "reviews") return { reviewPercent: 94, reviewsReady: true };
    return id === 42 ? slow.promise : { protondbTier: "silver", protondbReady: true };
  };
  toggle();
  await flush();
  assert.equal(state().activePreview.reviewPercent, 94);
  assert.equal(state().deferTrailer, false);
  card.appId = 43;
  mutate(card);
  advance(180);
  assert.equal(state().deferTrailer, true);
  card.appId = 44;
  mutate(card);
  assert.equal(timers.has(220), false);
  advance(180);
  await flush();
  advance(220);
  slow.resolve({ protondbTier: "gold", protondbReady: true });
  await flush();
  assert.equal(state().activePreview.appId, 44);
  assert.equal(state().activePreview.protondbTier, "silver");
  assert.equal(state().deferTrailer, false);
  toggle();
  assert.equal(state().sessionOpen, false);
});

test("stale data appears before revalidation and manual open works without prompts", async t => {
  const { toggle, api, counts } = await setup(t, { showTriggerPrompt: false });
  assert.equal(counts.rect, 0);
  const refresh = Promise.withResolvers();
  api.get_preview_details = (appId, allowStale) => allowStale
    ? { appId, status: "ok", stale: true, title: "Old" } : refresh.promise;
  toggle();
  await flush();
  assert.equal(state().activePreview.title, "Old");
  refresh.resolve({ appId: 42, status: "ok", title: "Fresh" });
  await flush();
  assert.equal(state().activePreview.title, "Fresh");
});

test("the prompt and R3 wait until Steam's startup movie has finished", async t => {
  const { win, card, toggle, mutate } = await setup(t);
  let playing = true;
  win.document.querySelector = selector => playing && selector.includes("Steam Spinner Preload") ? {} : null;
  mutate(card);
  assert.equal(state().focusedPrompt, null);
  // Steam also uses R3 to skip the movie.
  toggle();
  assert.equal(state().sessionOpen, false);

  // Removing the movie overlay is an ordinary DOM change elsewhere in the page.
  playing = false;
  mutate(win.document.body);
  assert.equal(state().focusedPrompt.appId, 42);
  toggle();
  assert.equal(state().sessionOpen, true);
});

test("the preview follows Steam when it replaces the gamepad window and skips the desktop window", async t => {
  const { win, toggle, tick, frame } = await setup(t);
  const show = instance => {
    globalThis.SteamUIStore = { WindowStore: { SteamUIWindows: [instance] } };
    tick(1000);
  };
  const clone = () => {
    const doc = { ...win.document };
    doc.createElement = () => ({ ...win.document.body, ownerDocument: doc });
    return { ...win, document: doc, closed: false };
  };
  toggle();
  await flush();
  const first = state().portalContainer;

  // A live window is kept even if another one, such as a game overlay, has focus.
  show({ BrowserWindow: clone() });
  assert.equal(state().portalContainer, first);
  assert.equal(state().sessionOpen, true);

  win.closed = true;
  show({ BrowserWindow: clone(), IsDesktopUIWindow: () => true });
  assert.equal(state().portalContainer, null);
  assert.equal(state().sessionOpen, false);

  const reopened = clone();
  show({ BrowserWindow: reopened, IsMainGamepadUIWindow: () => true });
  assert.equal(state().portalContainer.ownerDocument, reopened.document);
  frame();
  assert.equal(state().focusedPrompt.appId, 42);

  // Steam can also rebuild the document inside the same window while starting up.
  state().portalContainer.isConnected = false;
  const stale = state().portalContainer;
  tick(1000);
  assert.notEqual(state().portalContainer, stale);
  assert.equal(state().portalContainer.isConnected, true);
});
