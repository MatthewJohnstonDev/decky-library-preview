import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import ts from "typescript";
import { DEFAULT_SETTINGS } from "../src/types.ts";

// Exercise the real controller with a fake Steam window and deterministic timers.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    const mocks = {
      "@decky/api": "export const call = (...args) => globalThis.rpc(...args);",
      "@decky/ui": `
        export const findSP = () => globalThis.window, getFocusNavController = () => globalThis.window?.FocusNavController;
        export const Navigation = {}, Router = {}, footerClasses = {}, searchBarClasses = {},
          gamepadLibraryClasses = {}, gamepadTabbedPageClasses = {}, gamepadContextMenuClasses = {};
      `,
    };
    if (mocks[specifier]) {
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mocks[specifier]) };
    }
    // Only this plugin's own imports leave out the extension.
    if (!/^\.\.?\//.test(specifier) || /\.tsx?$/.test(specifier) ||
        context.parentURL?.includes("/node_modules/")) return next(specifier, context);
    const component = existsSync(new URL(specifier + ".tsx", context.parentURL));
    return next(specifier + (component ? ".tsx" : ".ts"), context);
  },
  load(url, context, next) {
    if (!url.endsWith(".tsx")) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.React },
    });
    return { shortCircuit: true, format: "module", source: outputText };
  },
});
const { previewController: controller } = await import("../src/previewController.ts");
const { installedGameIds } = await import("../src/utils/steamClient.ts");
const { settingsStore } = await import("../src/settingsStore.ts");
const { PreviewErrorBoundary } = await import("../src/components/LibraryPreviewHost.tsx");
const { diagnosticsStore } = await import("../src/diagnosticsStore.ts");
hooks.deregister();

const flush = () => new Promise(resolve => setImmediate(resolve));
const state = () => controller.getState();

async function setup(t, settings = {}, focusNav) {
  const events = {};
  const timers = new Map();
  const intervals = new Map();
  const calls = [];
  const counts = { artwork: 0, overview: 0, rect: 0, chrome: 0, modal: 0, achievements: 0 };
  let raf, observer;
  const element = () => ({
    nodeType: 1, tagName: "DIV", isConnected: true,
    addEventListener(key, fn) { events[key] = fn; }, removeEventListener() {},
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
    FocusNavController: focusNav,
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
  // Like the backend, keep every setting and answer each save with all of them.
  let stored = { ...settingsStore.getSnapshot() };
  const api = {
    get_settings: () => ({ ...stored }),
    save_settings: patch => ({ ...(stored = { ...stored, ...patch }) }),
    get_preview_details: appId => ({ appId, status: "ok", title: "Game " + appId }),
    get_preview_extra: () => ({}),
    get_header_art: () => null,
    connection_restored: () => null,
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
    ...DEFAULT_SETTINGS,
    enabled: true, playbackMode: "automatic", hltbDisplay: "off", showCompatibilityBadges: false,
    showTriggerPrompt: true, showRecentReviews: true, ...settings,
  });
  controller.start();
  frame();
  return {
    api, counts, card, element, frame, calls, win, events, timers,
    mutate(target) { observer?.([{ type: "childList", target, addedNodes: [] }]); frame(); },
    key(key, options = {}) {
      let prevented = false, stopped = false;
      events.keydown({ key, target: doc.activeElement, ...options,
        preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
      assert.equal(prevented, stopped);
      return prevented;
    },
    toggle() { events.vgp_onbuttondown({ detail: { button: 16 }, preventDefault() {}, stopPropagation() {} }); },
    tick(delay) { intervals.get(delay)(); },
    advance(delay) { const run = timers.get(delay); timers.delete(delay); run(); },
  };
}

test("mouse clicks use the same preview and media actions without changing Steam focus", async t => {
  const { api, events, win, card } = await setup(t, { playbackMode: "on_demand" });
  api.get_preview_details = appId => ({ appId, status: "ok", trailer: {mp4Url: "a"} });
  const click = (action, button = 0) => events.click({
    button, target: { closest: () => ({ dataset: { dlpAction: action } }) },
    preventDefault() {}, stopPropagation() {},
  });
  click("preview", 2);
  assert.equal(state().sessionOpen, false);
  click("preview");
  await flush();
  assert.equal(state().activeTarget.appId, 42);
  assert.equal(win.document.activeElement, card);
  let opened = 0;
  card.click = () => opened++;
  click("open");
  assert.equal(opened, 1);
  card.appId = 99;
  click("open");
  assert.equal(opened, 1);
  card.appId = 42;
  click("mute");
  assert.equal(state().activeTrailerMuted, null);
  click("cycle");
  assert.equal(state().activeMediaCycleIndex, 1);
  click("mute");
  assert.equal(state().activeTrailerMuted, false);
  win.document.querySelectorAll = q => q.includes("BasicUIContextMenu") ? [card] : [];
  click("mute");
  click("close");
  assert.equal(state().activeTrailerMuted, false);
  assert.equal(state().sessionOpen, true);
  win.document.querySelectorAll = () => [];
  click("close");
  assert.equal(state().sessionOpen, false);
  click("close");
  assert.equal(state().sessionOpen, false);
  win.location.pathname = "/store";
  click("preview");
  assert.equal(state().sessionOpen, false);
});

test("a drawing error closes the preview and gives the library its width back", async t => {
  const { win, toggle } = await setup(t);
  const split = new Set();
  win.document.documentElement.classList = {
    add: name => split.add(name), remove: name => split.delete(name), contains: name => split.has(name),
  };
  toggle();
  await flush();
  assert.equal(state().sessionOpen, true);
  assert.equal(split.size, 1);

  assert.deepEqual(PreviewErrorBoundary.getDerivedStateFromError(), { hasError: true });
  new PreviewErrorBoundary({}).componentDidCatch(new Error("bad data"));
  assert.equal(state().sessionOpen, false);
  assert.equal(state().activeTarget, null);
  assert.equal(split.size, 0);
  assert.equal(state().focusedPrompt.appId, 42);
  assert.equal(diagnosticsStore.getSnapshot().lastError, "Render error: bad data");

  // The next press tries again.
  toggle();
  await flush();
  assert.equal(state().activeTarget.appId, 42);
  assert.equal(split.size, 1);
});

test("mouse users can leave a hovered game for Preview without opening a recycled card", async t => {
  const { events, card, win, advance, frame, element, timers } = await setup(t);
  win.document.activeElement = win.document.body;
  const preview = () => events.click({ button: 0, target: { closest: () => ({ dataset: { dlpAction: "preview" } }) },
    preventDefault() {}, stopPropagation() {} });
  const hover = { ...element(), appId: 75 };
  // The first move only sets a starting point.
  events.mousemove({ screenX: 10, screenY: 10 });
  events.mousemove({ screenX: 14, screenY: 12 });
  events.mouseover({ target: hover });
  advance(180);
  assert.equal(state().focusedPrompt.appId, 75);
  assert.equal(state().keyboardActive, true);
  assert.equal(state().sessionOpen, false);
  events.mouseover({ target: card });
  state().portalContainer.contains = el => el === state().portalContainer;
  events.mouseover({ target: state().portalContainer });
  assert.equal(timers.has(180), false);
  hover.appId = 99;
  preview();
  assert.equal(state().sessionOpen, false);
  events.mouseover({ target: hover });
  advance(180);
  preview();
  assert.equal(state().activeTarget.appId, 99);
  win.document.activeElement = card;
  events.vgp_ondirection({ detail: { source: 1 } });
  frame();
  advance(180);
  assert.equal(state().activeTarget.appId, 42);
  assert.equal(state().keyboardActive, false);
});

test("a game sliding under a still pointer or a touch tap does not replace the D-pad selection", async t => {
  const { events, element, advance, frame, toggle, timers } = await setup(t);
  toggle();
  await flush();
  assert.equal(state().activeTarget.appId, 42);
  const under = { ...element(), appId: 75 };

  // The grid scrolls or reflows under a pointer that has not moved since the page loaded.
  events.mouseover({ target: under });
  assert.equal(timers.has(180), false);

  // The pointer moved earlier, but the D-pad has been used since.
  events.mousemove({ screenX: 10, screenY: 10 });
  events.mousemove({ screenX: 20, screenY: 10 });
  events.vgp_ondirection({ detail: { source: 1 } });
  frame();
  events.mousemove({ screenX: 20, screenY: 10 });
  events.mouseover({ target: under });
  assert.equal(timers.has(180), false);

  // Touch taps send mouse events too.
  const touch = { sourceCapabilities: { firesTouchEvents: true } };
  events.mousemove({ screenX: 300, screenY: 200, ...touch });
  events.mouseover({ target: under, ...touch });
  assert.equal(timers.has(180), false);
  assert.equal(state().activeTarget.appId, 42);
  assert.equal(state().keyboardActive, false);

  // A real move still lets the mouse choose a game.
  events.mousemove({ screenX: 310, screenY: 200 });
  events.mouseover({ target: under });
  advance(180);
  assert.equal(state().activeTarget.appId, 75);
  assert.equal(state().keyboardActive, true);
});

test("F10 toggles once per press and the prompt follows keyboard and gamepad navigation", async t => {
  const { key, events, win } = await setup(t, { toggleShortcut: "l3" });
  assert.equal(state().keyboardActive, false);
  key("ArrowRight");
  assert.equal(state().keyboardActive, true);
  events.vgp_onbuttondown({ detail: { button: 11, source: 2 } });
  events.vgp_ondirection({ detail: { button: 11, source: 2 } });
  assert.equal(state().keyboardActive, true);
  assert.equal(key("F10"), true);
  assert.equal(state().activeTarget.appId, 42);
  key("F10", { repeat: true });
  assert.equal(state().sessionOpen, true);
  events.vgp_ondirection({ detail: { source: 1 } });
  assert.equal(state().keyboardActive, false);
  assert.equal(key("F10"), true);
  assert.equal(state().keyboardActive, true);
  assert.equal(state().focusedPrompt.appId, 42);
  assert.equal(state().sessionOpen, false);
  win.location.pathname = "/home";
  events.vgp_onbuttondown({ detail: { button: 15 }, preventDefault() {}, stopPropagation() {} });
  assert.equal(state().keyboardActive, false);
  assert.equal(state().sessionOpen, true);
  assert.equal(key("F10"), true);
  assert.equal(state().sessionOpen, false);
});

test("Steam's navigation source sets the initial hint and updates it without moving focus", async t => {
  let notify;
  await setup(t, {}, { NavigationSource: {
    Value: { eActivationSourceType: 2 },
    Subscribe(fn) { notify = fn; return { Unregister() { notify = null; } }; },
  } });
  assert.equal(state().keyboardActive, true);
  notify({ eActivationSourceType: 1 });
  assert.equal(state().keyboardActive, false);
  notify({ eActivationSourceType: 2 });
  assert.equal(state().keyboardActive, true);
  controller.stop();
  assert.equal(notify, null);
});

test("F10 respects Steam input, overlays, route restrictions and hidden prompts", async t => {
  const { win, card, key } = await setup(t, { showTriggerPrompt: false });
  for (const flag of ["shiftKey", "altKey", "ctrlKey", "metaKey", "isComposing", "defaultPrevented"]) {
    assert.equal(key("F10", { [flag]: true }), false);
  }
  assert.equal(key("F10", { target: { isContentEditable: true } }), false);
  assert.equal(key("F10", { target: { closest: () => ({ tagName: "INPUT" }) } }), false);
  win.document.activeElement = win.document.body;
  assert.equal(key("F10"), false);
  win.document.activeElement = card;
  win.location.pathname = "/store";
  assert.equal(key("F10"), false);
  win.location.pathname = "/library";
  assert.equal(key("F10"), true);
  assert.equal(state().activeTarget.appId, 42);
  win.document.querySelector = q => q.includes("Steam Spinner Preload") ? {} : null;
  assert.equal(key("F10"), false);
  assert.equal(state().sessionOpen, true);
  win.document.querySelector = () => null;
  assert.equal(key("F10"), true);
  assert.equal(state().focusedPrompt, null);
  await settingsStore.setPatch({ enabled: false });
  assert.equal(key("F10"), false);
});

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

test("F11 starts and cycles on-demand media, and F5 follows trailer audio and remapped buttons", async t => {
  const { api, key, events, toggle } = await setup(t, {
    playbackMode: "on_demand", muteShortcut: "l3", mediaCycleShortcut: "y",
  });
  api.get_preview_details = appId => ({ appId, status: "ok", trailer: { mp4Url: "a" } });
  assert.equal(key("F11"), false);
  assert.equal(key("F5"), false);
  toggle();
  await flush();
  assert.equal(key("F5"), false);
  assert.equal(key("F11"), true);
  assert.equal(state().keyboardActive, true);
  assert.equal(state().activeMediaCycleIndex, 1);
  assert.equal(key("F5"), true);
  assert.equal(state().activeTrailerMuted, false);
  key("F5", { repeat: true });
  key("F11", { repeat: true });
  assert.equal(state().activeTrailerMuted, false);
  assert.equal(state().activeMediaCycleIndex, 1);
  events.vgp_onbuttondown({ detail: { button: 15 }, preventDefault() {}, stopPropagation() {} });
  assert.equal(state().keyboardActive, false);
  assert.equal(state().activeTrailerMuted, true);
  assert.equal(key("F11"), true);
  assert.equal(key("F5"), false);
  assert.equal(state().activeMediaCycleIndex, 2);
  events.vgp_onbuttondown({ detail: { button: 4 }, preventDefault() {}, stopPropagation() {} });
  assert.equal(state().activeMediaCycleIndex, 3);
  assert.equal(state().keyboardActive, false);
});

test("media keys respect disabled actions, text input, menus, modifiers and offline mode", async t => {
  const { api, key, events, win, toggle } = await setup(t);
  api.get_preview_details = appId => ({ appId, status: "ok",
    trailer: { mp4Url: "a" }, screenshots: ["s1", "s2"] });
  toggle();
  await flush();
  for (const code of ["F5", "F11"]) {
    assert.equal(key(code, { shiftKey: true }), false);
    assert.equal(key(code, { target: { isContentEditable: true } }), false);
    win.document.querySelectorAll = q => q.includes("BasicUIContextMenu") ? [win.document.activeElement] : [];
    assert.equal(key(code), false);
    win.document.querySelectorAll = () => [];
  }
  await settingsStore.setPatch({ mediaCycleShortcut: "none", muteShortcut: "none" });
  assert.equal(key("F5"), false);
  assert.equal(key("F11"), false);
  await settingsStore.setPatch({ playbackMode: "screenshots", mediaCycleShortcut: "l3", muteShortcut: "y" });
  assert.equal(key("F5"), false);
  assert.equal(key("F11"), true);
  assert.equal(state().activeMediaCycleIndex, 1);
  win.navigator = { onLine: false };
  events.offline();
  assert.equal(key("F11"), false);
  assert.equal(key("F5"), false);
});

test("offline browsing uses cache-only requests and refreshes the active card on reconnect", async t => {
  const { api, calls, events, win, toggle } = await setup(t, { hltbDisplay: "main" });
  globalThis.appStore.GetAppOverviewByAppID = () => ({ steam_deck_compat_category: 3 });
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
  assert.ok(state().activeLocalOverview);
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

test("reconnecting retries lookups that failed while offline before reloading the preview", async t => {
  const { api, calls, events, win, toggle } = await setup(t, { hltbDisplay: "main" });
  let restored = false;
  api.connection_restored = () => { restored = true; };
  // The backend answers from the failures it saved until it hears about the reconnection.
  api.get_preview_details = appId => restored
    ? { appId, status: "ok", title: "Back online" } : { appId, status: "error", offline: true };
  api.get_hltb_time = () => restored ? { status: "ok", mainHours: 5 } : { status: "error" };
  toggle();
  await flush();
  assert.equal(state().activePreview.status, "error");
  assert.equal(state().activeHltb.status, "error");
  win.navigator = { onLine: false };
  events.offline();
  win.navigator.onLine = true;
  events.online();
  await flush();
  assert.equal(state().activePreview.title, "Back online");
  assert.equal(state().activeHltb.mainHours, 5);
  const notice = calls.findIndex(c => c[0] === "connection_restored");
  assert.ok(notice > 0);
  assert.ok(calls.slice(notice).some(c => c[0] === "get_preview_details"));
});

test("an answer received before the backend hears about the reconnection is not kept", async t => {
  const { api, events, win, toggle } = await setup(t, { hltbDisplay: "main" });
  const notice = Promise.withResolvers();
  let restored = false;
  api.connection_restored = () => notice.promise.then(() => { restored = true; });
  api.get_hltb_time = () => restored ? { status: "ok", mainHours: 5 } : { status: "not_found" };
  win.navigator = { onLine: false };
  events.offline();
  win.navigator.onLine = true;
  events.online();
  // The preview opens while the backend is still handling the reconnection.
  toggle();
  await flush();
  assert.equal(state().activeHltb.status, "not_found");
  notice.resolve();
  await flush();
  assert.equal(state().activeHltb.mainHours, 5);
});

test("a late reconnect reply leaves an offline preview in progress intact", async t => {
  const { api, calls, events, win, toggle } = await setup(t);
  const notice = Promise.withResolvers();
  const details = Promise.withResolvers();
  api.connection_restored = () => notice.promise;
  api.get_preview_details = () => details.promise;
  win.navigator = { onLine: false };
  events.offline();
  win.navigator.onLine = true;
  events.online();
  win.navigator.onLine = false;
  events.offline();
  toggle();
  await flush();
  notice.resolve();
  await flush();
  details.resolve({ appId: 42, status: "ok", title: "Cached", cached: true });
  await flush();
  assert.equal(state().offline, true);
  assert.equal(state().activePreview.title, "Cached");
  assert.deepEqual(calls.filter(c => c[0] === "get_preview_details"),
    [["get_preview_details", 42, true, true]]);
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

test("Steam's context menu keeps the preview open beneath it until the menu closes", async t => {
  const { win, events, card, element, toggle, frame } = await setup(t);
  let menus = [], overlays = [];
  win.document.querySelectorAll = q =>
    q.includes("BasicUIContextMenu") ? menus : q.includes("ModalOverlayContent") ? overlays : [];
  const press = button => {
    let consumed = false;
    events.vgp_onbuttondown({ detail: { button }, preventDefault() { consumed = true; }, stopPropagation() {} });
    return consumed;
  };
  const focus = el => { win.document.activeElement = el; events.focusin({ target: el }); frame(); };
  toggle();
  await flush();
  const layers = [];
  state().portalContainer.style.setProperty = (key, value) => layers.push([key, value]);
  state().portalContainer.style.removeProperty = key => layers.push([key, null]);

  // Steam opens the menu inside its modal overlay, over a dimmed backdrop, and focuses it.
  const menu = element();
  const menuOverlay = { ...element(), contains: el => el === menu };
  const backdrop = { ...element(), classList: { contains: name => name === "ModalOverlayBackground" } };
  menus = [menu];
  overlays = [menuOverlay, backdrop];
  focus(element());
  assert.equal(state().sessionOpen, true);
  assert.equal(state().menuOpen, true);
  assert.equal(state().activeTarget.appId, 42);
  assert.deepEqual(layers, [["z-index", "1499"]]);

  // The menu uses its own buttons, so the inspector's shortcuts and Escape do nothing.
  assert.equal(press(16), false);
  assert.equal(press(4), false);
  events.keydown({ key: "Escape" });
  assert.equal(state().sessionOpen, true);

  // Closing the menu returns focus to the same game.
  menus = [];
  overlays = [];
  focus(card);
  assert.equal(state().menuOpen, false);
  assert.equal(state().activeTarget.appId, 42);
  assert.deepEqual(layers.at(-1), ["z-index", null]);
  assert.equal(press(16), true);
  assert.equal(state().sessionOpen, false);

  // A menu still keeps a closed preview from opening behind it.
  menus = [menu];
  overlays = [menuOverlay, backdrop];
  focus(element());
  assert.equal(state().focusedPrompt, null);
  toggle();
  assert.equal(state().sessionOpen, false);

  // A dialog, such as one chosen from the menu, closes the preview as before.
  menus = [];
  overlays = [];
  focus(card);
  toggle();
  await flush();
  assert.equal(state().sessionOpen, true);
  overlays = [element()];
  focus(element());
  assert.equal(state().sessionOpen, false);
  assert.equal(state().menuOpen, false);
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

test("a new document in the same window leaves nothing behind in the old one", async t => {
  const { win, toggle, tick } = await setup(t);
  const splitDocument = () => {
    const classes = new Set(), doc = { ...win.document };
    doc.documentElement = { ...win.document.documentElement, classes, classList: {
      add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name),
    } };
    doc.createElement = () => ({ ...win.document.body, ownerDocument: doc });
    return doc;
  };
  const old = win.document = splitDocument();
  tick(1000);
  toggle();
  await flush();
  assert.equal(old.documentElement.classes.size, 1);
  win.document = splitDocument();
  tick(1000);
  assert.equal(old.documentElement.classes.size, 0);
  assert.equal(state().portalContainer.ownerDocument, win.document);
});

test("cleanup finishes even when Steam's destroyed window makes a step fail", async t => {
  let subscribed = 0;
  const { win, toggle, tick } = await setup(t, {}, {
    NavigationSource: { Subscribe() { subscribed++; return { Unregister() { subscribed--; } }; } },
  });
  const attachTo = ResizeObserver => {
    const classes = new Set(), doc = { ...win.document, defaultView: { ResizeObserver } };
    doc.documentElement = { ...win.document.documentElement, classList: {
      add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name),
    } };
    doc.createElement = () => ({ ...win.document.body, ownerDocument: doc });
    win.document = doc;
    tick(1000);
    return classes;
  };
  let broken = false;
  attachTo(class { observe() {} disconnect() { if (broken) throw new Error("gone"); } });
  toggle();
  await flush();
  assert.equal(state().sessionOpen, true);
  const { disconnect } = MutationObserver.prototype;
  MutationObserver.prototype.disconnect = () => { throw new Error("gone"); };
  broken = true;
  const next = attachTo(undefined);
  MutationObserver.prototype.disconnect = disconnect;
  assert.equal(subscribed, 1);
  // The next window can still be narrowed.
  toggle();
  await flush();
  assert.equal(state().sessionOpen, true);
  assert.equal(next.size, 1);
});

const HEROIC = 3012345678;
const useBridge = (win, lookup = id => id === HEROIC ? 620 : null, version = 1) => {
  win.__HEROIC_INTEGRATION__ = { version, getSteamAppIdForShortcut: lookup };
};
const storeGame = appId => ({ appId, status: "ok", title: "Game " + appId, trailer: { mp4Url: appId + ".mp4" } });

test("a matched Heroic shortcut shows its Steam release", async t => {
  const { api, calls, card, counts, toggle, win } = await setup(t, {
    hltbDisplay: "main", showCompatibilityBadges: true,
  });
  useBridge(win);
  api.get_preview_details = storeGame;
  api.get_header_art = () => "data:image/jpeg;base64,AA==";
  api.get_preview_extra = (id, kind) => kind === "reviews"
    ? { reviewPercent: 94, reviewsReady: true } : { protondbTier: "gold", protondbReady: true };
  api.get_hltb_time = () => ({ status: "ok", mainHours: 8 });
  card.appId = HEROIC;
  toggle();
  await flush();
  assert.equal(state().activeTarget.appId, HEROIC);
  assert.equal(state().activeStoreAppId, 620);
  assert.equal(state().activeLocalOverview.appId, HEROIC);
  assert.equal(state().activeLocalOverview.displayName, "Game " + HEROIC);
  assert.equal(state().activePreview.status, "ok");
  assert.equal(state().activePreview.trailer.mp4Url, "620.mp4");
  assert.equal(state().activePreview.reviewPercent, 94);
  assert.equal(state().activePreview.protondbTier, "gold");
  assert.equal(state().cachedHeader, "data:image/jpeg;base64,AA==");
  assert.equal(state().activeHltb.mainHours, 8);
  const requests = calls.filter(c => /^get_(preview|header|hltb)/.test(c[0]));
  assert.deepEqual(requests.map(c => c[0]).sort(),
    ["get_header_art", "get_hltb_time", "get_preview_details", "get_preview_extra", "get_preview_extra", "get_preview_extra"]);
  assert.deepEqual(requests.filter(c => c[0] === "get_preview_extra").map(c => c[2]).sort(),
    ["protondb", "recent", "reviews"]);
  assert.ok(requests.every(c => c[1] === 620));
  // HowLongToBeat gets the Steam release's title, never the shortcut's library name.
  assert.equal(requests.find(c => c[0] === "get_hltb_time")[2], "Game 620");
  assert.equal(counts.achievements, 0);
  toggle();
  assert.equal(state().activeStoreAppId, null);
});

test("turning on details for an open Heroic preview uses the right ID for each", async t => {
  const { api, calls, card, counts, toggle, win } = await setup(t);
  useBridge(win);
  api.get_preview_details = storeGame;
  api.get_preview_extra = (id, kind) => kind === "protondb" ? { protondbTier: "gold", protondbReady: true } : {};
  card.appId = HEROIC;
  toggle();
  await flush();
  await settingsStore.setPatch({ showCompatibilityBadges: true });
  await flush();
  assert.deepEqual(calls.filter(c => c.includes("protondb")), [["get_preview_extra", 620, "protondb"]]);
  assert.equal(state().activePreview.protondbTier, "gold");
  assert.equal(counts.achievements, 0);
});

test("stale details and their header appear for a Heroic game before revalidation", async t => {
  const { api, card, toggle, win } = await setup(t);
  useBridge(win);
  const refresh = Promise.withResolvers();
  api.get_preview_details = (appId, allowStale) => allowStale
    ? { ...storeGame(appId), stale: true, title: "Old" } : refresh.promise;
  api.get_header_art = () => "data:image/jpeg;base64,AA==";
  card.appId = HEROIC;
  toggle();
  await flush();
  assert.equal(state().activePreview.title, "Old");
  assert.equal(state().cachedHeader, "data:image/jpeg;base64,AA==");
  refresh.resolve({ ...storeGame(620), title: "Fresh" });
  await flush();
  assert.equal(state().activePreview.title, "Fresh");
});

test("shortcuts without a usable Heroic match stay non-Steam and make no store request", async t => {
  const { api, calls, card, toggle, win } = await setup(t, { hltbDisplay: "main" });
  api.get_hltb_time = () => ({ status: "not_found" });
  card.appId = HEROIC;
  const cases = {
    "no bridge": () => {},
    "no match": () => useBridge(win, () => null),
    "other version": () => useBridge(win, () => 620, 2),
    "missing lookup": () => { win.__HEROIC_INTEGRATION__ = { version: 1 }; },
    "throwing lookup": () => useBridge(win, () => { throw new Error("broken"); }),
    "throwing bridge": () => Object.defineProperty(win, "__HEROIC_INTEGRATION__", {
      configurable: true, get() { throw new Error("broken"); },
    }),
  };
  for (const id of [0, -1, 1.5, NaN, "620", 2147483648, HEROIC, undefined]) {
    cases[`invalid ID ${String(id)} (${typeof id})`] = () => useBridge(win, () => id);
  }
  for (const [name, install] of Object.entries(cases)) {
    delete win.__HEROIC_INTEGRATION__;
    install();
    toggle();
    await flush();
    assert.equal(state().sessionOpen, true, name);
    assert.equal(state().activePreview.status, "non_steam", name);
    assert.equal(state().activePreview.appId, HEROIC, name);
    assert.equal(state().activeStoreAppId, null, name);
    toggle();
  }
  assert.equal(calls.some(c => /^get_(preview|header)/.test(c[0])), false);
  // The name is one the user gave the shortcut, so HowLongToBeat gets it only with permission.
  assert.equal(calls.some(c => c[0] === "get_hltb_time"), false);
  await settingsStore.setPatch({ hltbNonSteam: true });
  delete win.__HEROIC_INTEGRATION__;
  toggle();
  await flush();
  assert.deepEqual(calls.filter(c => c[0] === "get_hltb_time"),
    [["get_hltb_time", HEROIC, "Game " + HEROIC, false]]);
});

test("a matched shortcut without a Steam title looks up its library name only with permission", async t => {
  const { api, calls, card, toggle, win } = await setup(t, { hltbDisplay: "main" });
  useBridge(win);
  api.get_hltb_time = () => ({ status: "ok", mainHours: 4 });
  const lookups = () => calls.filter(c => c[0] === "get_hltb_time");
  card.appId = HEROIC;
  const replies = {
    "not on the store": async appId => ({ appId, status: "not_found", title: null }),
    "request failed": async () => { throw new Error("backend unavailable"); },
  };
  for (const [name, reply] of Object.entries(replies)) {
    api.get_preview_details = reply;
    controller.clearMemoryCache();
    await settingsStore.setPatch({ hltbNonSteam: false });
    calls.length = 0;
    toggle();
    await flush();
    assert.deepEqual(lookups(), [], name);
    toggle();
    await settingsStore.setPatch({ hltbNonSteam: true });
    toggle();
    await flush();
    // The shortcut's own ID, so the backend checks the non-Steam permission again.
    assert.deepEqual(lookups(), [["get_hltb_time", HEROIC, "Game " + HEROIC, false]], name);
    assert.equal(state().activeHltb.mainHours, 4, name);
    toggle();
  }
});

test("allowing a HowLongToBeat lookup applies to the preview already open", async t => {
  const { api, calls, card, toggle } = await setup(t);
  api.get_hltb_time = () => ({ status: "ok", mainHours: 6 });
  const lookups = () => calls.filter(c => c[0] === "get_hltb_time");
  toggle();
  await flush();
  assert.deepEqual(lookups(), []);
  await settingsStore.setPatch({ hltbDisplay: "main" });
  await flush();
  assert.deepEqual(lookups(), [["get_hltb_time", 42, "Game 42", false]]);
  assert.equal(state().activeHltb.mainHours, 6);
  // Changing how times are shown needs no new lookup.
  await settingsStore.setPatch({ hltbDisplay: "all" });
  await flush();
  assert.equal(lookups().length, 1);

  toggle();
  card.appId = HEROIC;
  toggle();
  await flush();
  assert.equal(lookups().length, 1);
  await settingsStore.setPatch({ hltbNonSteam: true });
  await flush();
  assert.deepEqual(lookups().at(-1), ["get_hltb_time", HEROIC, "Game " + HEROIC, false]);
  assert.equal(state().activeHltb.mainHours, 6);
});

test("a Heroic match that becomes available later is used the next time a preview opens", async t => {
  const { api, card, toggle, win } = await setup(t);
  api.get_preview_details = storeGame;
  card.appId = HEROIC;
  toggle();
  await flush();
  assert.equal(state().activePreview.status, "non_steam");
  toggle();
  useBridge(win);
  toggle();
  await flush();
  assert.equal(state().activePreview.trailer.mp4Url, "620.mp4");
  // Reloading Heroic Integration replaces the bridge.
  toggle();
  useBridge(win, () => 730);
  toggle();
  await flush();
  assert.equal(state().activePreview.trailer.mp4Url, "730.mp4");
});

test("switching between Heroic and Steam games keeps late results apart", async t => {
  const { api, card, mutate, advance, toggle, win } = await setup(t, { showCompatibilityBadges: true, hltbDisplay: "main" });
  useBridge(win);
  const slow = { reviews: Promise.withResolvers(), hltb: Promise.withResolvers(), steam: Promise.withResolvers() };
  api.get_preview_details = id => id === 43 ? slow.steam.promise : storeGame(id);
  api.get_preview_extra = (id, kind) => id === 620 && kind === "reviews" ? slow.reviews.promise : {};
  api.get_hltb_time = id => id === 620 ? slow.hltb.promise : { status: "ok", mainHours: 3 };
  const show = async id => { card.appId = id; mutate(card); advance(180); await flush(); };
  card.appId = HEROIC;
  toggle();
  await flush();
  await show(42);
  slow.reviews.resolve({ reviewPercent: 94, reviewsReady: true });
  slow.hltb.resolve({ status: "ok", mainHours: 8 });
  await flush();
  assert.equal(state().activeStoreAppId, 42);
  assert.equal(state().activePreview.appId, 42);
  assert.equal(state().activePreview.reviewPercent, undefined);
  assert.equal(state().activeHltb.mainHours, 3);

  await show(43);
  await show(HEROIC);
  slow.steam.resolve(storeGame(43));
  await flush();
  assert.equal(state().activePreview.appId, 620);
  assert.equal(state().activePreview.reviewPercent, 94);
  assert.equal(state().activeHltb.mainHours, 8);
});

test("normal Steam games never consult the Heroic bridge", async t => {
  const { api, calls, counts, toggle, win } = await setup(t, { showCompatibilityBadges: true });
  useBridge(win, () => assert.fail("bridge used for a Steam game"));
  toggle();
  await flush();
  const requests = () => calls.filter(c => /^get_(preview|header)/.test(c[0]));
  assert.deepEqual(requests(), [
    ["get_preview_details", 42, true, false], ["get_header_art", 42, false],
    ["get_preview_extra", 42, "reviews"], ["get_preview_extra", 42, "protondb"],
    ["get_preview_extra", 42, "recent"],
  ]);
  // Achievements are no longer shown, so they are never requested.
  assert.equal(counts.achievements, 0);

  // A normal ID that Steam itself reports as a shortcut stays non-Steam.
  toggle();
  globalThis.appStore.GetAppOverviewByAppID = id => ({ display_name: "Mod " + id, BIsModOrShortcut: () => true });
  api.get_preview_details = () => assert.fail("store request for a mod");
  toggle();
  await flush();
  assert.equal(state().activePreview.status, "non_steam");
});

test("a shortcut with a Steam-range ID uses the title-only HowLongToBeat lookup", async t => {
  const { api, calls, toggle } = await setup(t, { hltbDisplay: "main" });
  globalThis.appStore.GetAppOverviewByAppID = () => ({
    display_name: "My Mod", BIsModOrShortcut: () => true,
  });
  api.get_hltb_time = () => ({ status: "ok", mainHours: 3 });
  const lookups = () => calls.filter(c => c[0] === "get_hltb_time");
  toggle();
  await flush();
  assert.deepEqual(lookups(), []);
  toggle();
  await settingsStore.setPatch({ hltbNonSteam: true });
  toggle();
  await flush();
  assert.equal(state().activeTarget.appId, 42);
  assert.deepEqual(lookups(), [["get_hltb_time", 0, "My Mod", false]]);
  assert.equal(state().activeHltb.mainHours, 3);
});

test("optional Steam lookups respect settings and cached results", async t => {
  const { api, calls, toggle, card, mutate, advance } = await setup(t, { showRecentReviews: false });
  api.get_preview_extra = (id, kind) => {
    if (kind === "reviews") return { reviewsReady: true, deckCategory: id === 44 ? 3 : 2 };
    if (kind === "recent") return { recentReady: true, recentReviewPercent: 85 };
    return { protondbReady: true };
  };
  const lookups = kind => calls.filter(c => c[0] === "get_preview_extra" && c[2] === kind).map(c => c[1]);
  toggle();
  await flush();
  assert.deepEqual(lookups("recent"), []);
  await settingsStore.setPatch({ showRecentReviews: true, showCompatibilityBadges: true });
  await flush();
  assert.equal(state().activePreview.recentReviewPercent, 85);
  for (const id of [43, 44, 43]) {
    card.appId = id;
    mutate(card);
    advance(180);
    await flush();
  }
  // Deck notes are no longer shown, so Valve's report is never requested.
  assert.deepEqual(lookups("deck"), []);
  assert.deepEqual(lookups("recent"), [42, 43, 44]);
  assert.equal(state().activePreview.recentReviewPercent, 85);
});

test("HowLongToBeat lookups wait for the saved settings to load", async t => {
  const { api, calls, card, toggle } = await setup(t, { hltbDisplay: "main" });
  api.get_hltb_time = () => ({ status: "ok", mainHours: 5 });
  const lookups = () => calls.filter(c => c[0] === "get_hltb_time");
  // As just after Steam starts, the preview opens before the saved settings arrive.
  const loadLater = saved => {
    const reply = Promise.withResolvers();
    settingsStore.initialized = false;
    api.get_settings = () => reply.promise;
    return () => reply.resolve({ ...settingsStore.getSnapshot(), ...saved });
  };

  let arrive = loadLater({ hltbDisplay: "off" });
  toggle();
  await flush();
  arrive();
  await flush();
  assert.equal(state().settings.hltbDisplay, "off");
  assert.deepEqual(lookups(), []);

  // Permission to send a shortcut's name can arrive late too.
  toggle();
  card.appId = HEROIC;
  arrive = loadLater({ hltbDisplay: "main", hltbNonSteam: true });
  toggle();
  await flush();
  assert.deepEqual(lookups(), []);
  arrive();
  await flush();
  assert.deepEqual(lookups(), [["get_hltb_time", HEROIC, "Game " + HEROIC, false]]);
});

test("HowLongToBeat waits for queued saves and looks up only the still-open game", async t => {
  const { api, calls, toggle, card, mutate, advance } = await setup(t);
  const firstSave = Promise.withResolvers();
  const save = api.save_settings;
  api.save_settings = async patch => {
    if ("showGenres" in patch) await firstSave.promise;
    return save(patch);
  };
  api.get_hltb_time = () => api.get_settings().hltbDisplay === "off"
    ? { status: "disabled" } : { status: "ok", mainHours: 5 };

  const first = settingsStore.setPatch({ showGenres: true });
  await flush();
  const enable = settingsStore.setPatch({ hltbDisplay: "main" });
  toggle();
  await flush();
  card.appId = 43;
  mutate(card);
  advance(180);
  await flush();
  const beforeSave = calls.filter(c => c[0] === "get_hltb_time");
  firstSave.resolve();
  await Promise.all([first, enable]);
  await flush();
  assert.deepEqual(beforeSave, []);
  assert.deepEqual(calls.filter(c => c[0] === "get_hltb_time"),
    [["get_hltb_time", 43, "Game 43", false]]);
  assert.equal(state().activeHltb.mainHours, 5);
});

test("the open preview waits for the retry that enables HowLongToBeat", async t => {
  const { api, calls, toggle } = await setup(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const save = api.save_settings;
  let attempts = 0;
  api.save_settings = patch => {
    if (++attempts === 1) throw new Error("Decky restarting");
    return save(patch);
  };
  api.get_hltb_time = () => api.get_settings().hltbDisplay === "off"
    ? { status: "disabled" } : { status: "ok", mainHours: 5 };
  toggle();
  await flush();
  await settingsStore.setPatch({ hltbDisplay: "main" });
  await flush();
  const lookups = () => calls.filter(c => c[0] === "get_hltb_time");
  assert.deepEqual(lookups(), []);
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(attempts, 2);
  assert.deepEqual(lookups(), [["get_hltb_time", 42, "Game 42", false]]);
  assert.equal(state().activeHltb.mainHours, 5);
});

test("browsing during failed saves keeps only the current HowLongToBeat wait", async t => {
  const { api, calls, card, toggle, mutate, advance } = await setup(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const save = api.save_settings;
  api.save_settings = () => { throw new Error("Decky unavailable"); };
  api.get_hltb_time = () => ({ status: "ok", mainHours: 5 });
  const settle = settingsStore.whenSettled.bind(settingsStore);
  let waiting = 0;
  t.mock.method(settingsStore, "whenSettled", async (...args) => {
    waiting++;
    try { await settle(...args); } finally { waiting--; }
  });

  await settingsStore.setPatch({ showGenres: true });
  toggle();
  await flush();
  assert.equal(waiting, 0, "HowLongToBeat is off");
  await settingsStore.setPatch({ hltbDisplay: "main" });
  for (let id = 43; id <= 142; id++) {
    card.appId = id;
    mutate(card);
    advance(180);
    await flush();
    assert.equal(waiting, 1);
  }
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(waiting, 1);
  toggle();
  await flush();
  assert.equal(waiting, 0, "closing releases the last wait before the next retry");

  card.appId = 143;
  mutate(card);
  toggle();
  await flush();
  assert.equal(waiting, 1);
  api.save_settings = save;
  t.mock.timers.tick(4000);
  await flush();
  assert.equal(waiting, 0);
  assert.deepEqual(calls.filter(c => c[0] === "get_hltb_time"),
    [["get_hltb_time", 143, "Game 143", false]]);
  assert.equal(state().activeHltb.mainHours, 5);
});

test("stopping the plugin cancels a scheduled settings retry", async t => {
  const { api } = await setup(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let attempts = 0;
  api.save_settings = () => { attempts++; throw new Error("Decky restarting"); };
  await settingsStore.setPatch({ hltbNonSteam: true });
  controller.stop();
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(attempts, 1);
});

test("revoking shortcut permission before a retry prevents the pending lookup", async t => {
  const { api, calls, card, toggle } = await setup(t, { hltbDisplay: "main" });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const save = api.save_settings;
  let attempts = 0;
  api.save_settings = patch => {
    if (++attempts === 1) throw new Error("Decky restarting");
    return save(patch);
  };
  card.appId = HEROIC;
  toggle();
  await flush();
  await settingsStore.setPatch({ hltbNonSteam: true });
  await flush();
  await settingsStore.setPatch({ hltbNonSteam: false });
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(attempts, 2);
  assert.equal(api.get_settings().hltbNonSteam, false);
  assert.equal(calls.some(c => c[0] === "get_hltb_time"), false);
});

test("a disk write failure keeps a shortcut opt-out in effect through the retry", async t => {
  const { api, calls, card, toggle } = await setup(t, { hltbDisplay: "main", hltbNonSteam: true });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const save = api.save_settings;
  let attempts = 0;
  api.save_settings = patch => ++attempts === 1 ? { ...api.get_settings(), saveFailed: true } : save(patch);
  await settingsStore.setPatch({ hltbNonSteam: false });
  card.appId = HEROIC;
  toggle();
  await flush();
  assert.equal(state().settings.hltbNonSteam, false);
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(attempts, 2);
  assert.equal(api.get_settings().hltbNonSteam, false);
  assert.equal(calls.some(c => c[0] === "get_hltb_time"), false);
});

test("optional details wait for queued permissions and follow the current card", async t => {
  const { api, calls, toggle, card, mutate, advance } = await setup(t, { showRecentReviews: false });
  const slow = Promise.withResolvers();
  const save = api.save_settings;
  api.save_settings = async patch => {
    if ("showGenres" in patch) await slow.promise;
    return save(patch);
  };
  api.get_preview_extra = (id, kind) => {
    const saved = api.get_settings();
    if (kind === "reviews") return { reviewsReady: true, deckCategory: 2 };
    if (kind === "recent") return saved.showRecentReviews ? { recentReady: true, recentReviewPercent: 91 } : {};
    if (!saved.showCompatibilityBadges) return {};
    return { protondbReady: true, protondbTier: "gold" };
  };
  const first = settingsStore.setPatch({ showGenres: true });
  await flush();
  const enable = settingsStore.setPatch({ showRecentReviews: true, showCompatibilityBadges: true });
  toggle();
  await flush();
  card.appId = 43;
  mutate(card);
  advance(180);
  await flush();
  const extras = () => calls.filter(c => c[0] === "get_preview_extra" && c[2] !== "reviews");
  const early = extras();
  slow.resolve();
  await Promise.all([first, enable]);
  await flush();
  assert.deepEqual(early, []);
  assert.deepEqual(extras().map(c => c.slice(1)).sort(), [[43, "protondb"], [43, "recent"]]);
  assert.equal(state().activePreview.recentReviewPercent, 91);
  assert.equal(state().activePreview.protondbTier, "gold");
});

test("switching optional details off again while saving cancels their lookups", async t => {
  const { calls, toggle } = await setup(t, { showRecentReviews: false });
  toggle();
  await flush();
  await Promise.all([true, false].map(on =>
    settingsStore.setPatch({ showRecentReviews: on, showCompatibilityBadges: on })
  ));
  await flush();
  assert.deepEqual(calls.filter(c => c[0] === "get_preview_extra").map(c => c[2]), ["reviews"]);
});

test("offline HowLongToBeat times remain available while unrelated saves keep failing", async t => {
  const { api, calls, win, events, toggle, card } = await setup(t, { hltbDisplay: "main", hltbNonSteam: true });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  api.save_settings = () => ({ ...api.get_settings(), saveFailed: true });
  api.get_hltb_time = () => ({ status: "ok", cached: true, mainHours: 5 });
  await settingsStore.setPatch({ showGenres: true });
  win.navigator = { onLine: false };
  events.offline();
  for (const id of [42, HEROIC]) {
    card.appId = id;
    toggle();
    await flush();
    assert.equal(state().activeHltb?.mainHours, 5);
    toggle();
    t.mock.timers.tick(1000);
    await flush();
  }
  assert.deepEqual(calls.filter(c => c[0] === "get_hltb_time"), [
    ["get_hltb_time", 42, "Game 42", true],
    ["get_hltb_time", HEROIC, "Game " + HEROIC, true],
  ]);
});

test("a failed shortcut opt-in blocks only shortcut names", async t => {
  const { api, calls, toggle, card } = await setup(t, { hltbDisplay: "main" });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  api.save_settings = () => ({ ...api.get_settings(), saveFailed: true });
  api.get_hltb_time = () => ({ status: "ok", mainHours: 3 });
  await settingsStore.setPatch({ hltbNonSteam: true });
  toggle();
  await flush();
  assert.equal(state().activeHltb?.mainHours, 3);
  toggle();
  card.appId = HEROIC;
  toggle();
  await flush();
  assert.deepEqual(calls.filter(c => c[0] === "get_hltb_time"), [["get_hltb_time", 42, "Game 42", false]]);
});

test("context menu mutes trailer audio while open and restores the prior mute choice on close", async t => {
  const { api, win, card, element, events, frame, toggle } = await setup(t);
  api.get_preview_details = appId => ({ appId, status: "ok", trailer: { mp4Url: "a" } });
  const press = button => {
    let prevented = false;
    events.vgp_onbuttondown({
      detail: { button },
      preventDefault() { prevented = true; },
      stopPropagation() {},
    });
    return prevented;
  };
  const focus = el => { win.document.activeElement = el; events.focusin({ target: el }); frame(); };
  let menus = [];
  let overlays = [];
  const origQuery = win.document.querySelectorAll;
  win.document.querySelectorAll = q =>
    q.includes("BasicUIContextMenu") ? menus : q.includes("Overlay") ? overlays : origQuery(q);

  toggle();
  await flush();
  assert.equal(state().activeTrailerMuted, null);
  // Unmute trailer first (Y = 4).
  assert.equal(press(4), true);
  assert.equal(state().activeTrailerMuted, false);

  const menu = {
    nodeType: 1, tagName: "DIV", className: "BasicUIContextMenu",
    getBoundingClientRect: () => ({ left: 10, top: 10, width: 200, height: 200, right: 210, bottom: 210 }),
    contains: () => true,
  };
  const overlay = { ...menu, className: "Overlay", style: { zIndex: "1500" } };
  menus = [menu];
  overlays = [overlay];
  focus(element());
  assert.equal(state().menuOpen, true);
  assert.equal(state().activeTrailerMuted, true);

  menus = [];
  overlays = [];
  focus(card);
  assert.equal(state().menuOpen, false);
  assert.equal(state().activeTrailerMuted, false);
});

test("Escape consumes the event on dismiss, PageDown scrolls details, and failed trailers release mute", async t => {
  const { api, win, events, toggle, key } = await setup(t);
  api.get_preview_details = appId => ({
    appId, status: "ok", trailers: [{ mp4Url: "a" }, { mp4Url: "b" }], screenshots: ["s1"],
  });
  const press = button => {
    let prevented = false;
    events.vgp_onbuttondown({
      detail: { button },
      preventDefault() { prevented = true; },
      stopPropagation() {},
    });
    return prevented;
  };
  const scrollEvents = [];
  win.dispatchEvent = evt => { scrollEvents.push(evt.detail); return true; };

  toggle();
  await flush();

  // PageDown dispatches a scroll request and consumes the event.
  assert.equal(key("PageDown"), true);
  assert.equal(key("PageUp"), true);
  assert.deepEqual(scrollEvents, [{ page: 1 }, { page: -1 }]);

  // Trailer failure releases mute shortcut until cycling to the next media item.
  controller.setTrailerFailed(true);
  assert.equal(state().activeTrailerFailed, true);
  assert.equal(press(4), false);
  assert.equal(key("F5"), false);
  assert.equal(press(15), true); // L3 cycles to next trailer and clears failed flag
  assert.equal(state().activeTrailerFailed, false);
  assert.equal(press(4), true);

  // Direct audio badge click works even when the mute shortcut is set to Disabled.
  await settingsStore.setPatch({ muteShortcut: "none" });
  assert.equal(key("F5"), false);
  let prevented = false;
  events.click({
    button: 0,
    target: { closest: () => ({ dataset: { dlpAction: "audio" }, disabled: false }) },
    defaultPrevented: false,
    preventDefault: () => { prevented = true; },
    stopPropagation: () => {},
  });
  assert.equal(prevented, true);

  // Escape consumes the event when dismissing an open preview.
  assert.equal(key("Escape"), true);
  assert.equal(state().sessionOpen, false);
});

test("Test Preview reports unmet prerequisites and stays open once the user interacts", async t => {
  const { api, key } = await setup(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  api.get_preview_details = appId => ({ appId, status: "ok", trailer: { mp4Url: "a" } });

  await settingsStore.setPatch({ enabled: false });
  assert.match(controller.triggerTestPreview() ?? "", /Enable Library Preview/);

  await settingsStore.setPatch({ enabled: true });
  assert.equal(controller.triggerTestPreview(), null);
  await flush();
  assert.equal(state().sessionOpen, true);

  // Interacting cancels the 6-second auto-close timer.
  assert.equal(key("F5"), true);
  t.mock.timers.tick(7000);
  await flush();
  assert.equal(state().sessionOpen, true);
});
