import test from "node:test";
import { DEFAULT_SETTINGS } from "../src/types.ts";
import {
  compactMediaActionLabel,
  mediaState,
  resolveBindingChange,
  resolveFooterHintsLayout,
} from "../src/utils/media.ts";

test("manual playback starts with artwork, skips unplayable sources and returns to artwork", () => {
  const preview = { status: "ok", trailers: [{dashUrl: "x"}, {mp4Url: "a"}, {hlsUrl: "b"}], screenshots: ["c"] };
  for (const options of [{ playbackMode: "on_demand" }, { reduceMotion: true }]) {
    const get = index => mediaState(preview, { ...DEFAULT_SETTINGS, ...options }, index);
    assert.equal(get(0).trailer, null);
    assert.equal(get(0).action, "Play Trailer");
    assert.deepEqual(get(0).slides, []);
    assert.equal(get(0).mute, "none");
    assert.equal(get(1).trailer.mp4Url, "a");
    assert.equal(get(1).mute, "y");
    assert.equal(get(2).trailerLabel, "Trailer 2/2");
    assert.deepEqual(get(3).slides, ["c"]);
    assert.equal(get(3).mute, "none");
    assert.equal(get(4).action, "Play Trailer");
  }
});

test("static and offline modes never select a trailer or claim its audio button", () => {
  const game = { status: "ok", trailer: { mp4Url: "a" }, screenshots: ["s1", "s2"] };
  const screenshots = { ...DEFAULT_SETTINGS, playbackMode: "screenshots", screenshotSlideshow: false };
  const still = mediaState(game, screenshots, 1);
  assert.equal(still.slideStart, 1);
  assert.equal(still.trailer, null);
  assert.equal(still.mute, "none");
  assert.equal(still.action, "Next Screenshot");
  const offline = mediaState(game, DEFAULT_SETTINGS, 0, false, true);
  assert.deepEqual(offline.slides, []);
  assert.equal(offline.trailer, null);
  assert.equal(offline.cycle, "none");
  assert.equal(mediaState(game, DEFAULT_SETTINGS, 0, true).trailer, null);
  assert.equal(mediaState(game, DEFAULT_SETTINGS, 0).trailer.mp4Url, "a");
  assert.equal(mediaState(game, { ...DEFAULT_SETTINGS, playbackMode: "on_demand",
    mediaCycleShortcut: "r3" }, 0).cycle, "l3");
});
import { isPreviewAllowedOnRoute } from "../src/utils/previewRoute.ts";
import assert from "node:assert/strict";

import {
  clampSplitWidth,
  computeSplitInspectorPosition,
} from "../src/utils/positioning.ts";
import {
  extractAppIdFromCard,
  extractAppIdFromImageUrl,
  extractAppIdFromProps,
  findCardElementFromNode,
  isLikelyLibraryCardElement,
  isNonSteamAppId,
} from "../src/utils/appIdExtractor.ts";
import {
  formatHltbHours,
  formatReviewCount,
  getDeckBadgeInfo,
  getHltbTimes,
  getMuteShortcutButtonCode,
  getMuteShortcutLabel,
  getProtonDbBadgeInfo,
  getShortcutButtonCode,
  getShortcutLabel,
  MEDIA_KEY,
  MUTE_KEY,
  PREVIEW_KEY,
  mapSteamReviewScoreToDesc,
} from "../src/utils/reviewHelpers.ts";
import { AsyncLruCache } from "../src/utils/memoryCache.ts";
import {
  clampMediaAspectRatio,
  computeMediaAspectRatio,
  mediaFrameSize,
  trailerLevelCap,
} from "../src/utils/videoFraming.ts";
import {
  SPLIT_HEADER_ATTR,
  SPLIT_HOST_ATTR,
  buildSplitActiveCss,
  classifySplitHostMode,
  computeFooterHintsSlot,
  resolveSplitHeaderElement,
  resolveSplitHostElement,
  resolveSteamChromeMetrics,
} from "../src/utils/splitHostCore.ts";
import {
  findBlockingOverlay,
  findOpenContextMenu,
  layerBelow,
} from "../src/utils/steamOverlay.ts";

test("computeSplitInspectorPosition docks flush on the right edge and clamps width safely", () => {
  const viewport = { width: 1280, height: 800 };

  const defaultPos = computeSplitInspectorPosition(viewport);
  assert.deepEqual(defaultPos, {
    left: 1280 - 380,
    top: 48,
    width: 380,
    height: 800 - 96,
  });

  // Uses measured Steam Header / Footer heights when provided
  const flushPos = computeSplitInspectorPosition(viewport, {
    splitWidth: 360,
    topSafeMargin: 40,
    bottomSafeMargin: 40,
  });
  assert.deepEqual(flushPos, {
    left: 1280 - 360,
    top: 40,
    width: 360,
    height: 720,
  });

  // Clamps too-narrow and too-wide split widths safely
  assert.equal(clampSplitWidth(200, 1280), 280);
  assert.equal(clampSplitWidth(900, 1280), 560);
  assert.equal(clampSplitWidth(500, 800), 400);
});

test("extractAppIdFromImageUrl extracts appids from Steam asset URLs including underscore variants", () => {
  assert.equal(
    extractAppIdFromImageUrl("https://steamloopback.host/assets/1245620/library_600x900.jpg"),
    1245620
  );
  assert.equal(
    extractAppIdFromImageUrl("https://steamloopback.host/assets/1245620_library_600x900.jpg"),
    1245620
  );
  assert.equal(
    extractAppIdFromImageUrl("https://steamloopback.host/customimages/413150p.png"),
    413150
  );
  assert.equal(
    extractAppIdFromImageUrl("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/413150/header.jpg"),
    413150
  );
  assert.equal(
    extractAppIdFromImageUrl("file:///home/deck/.local/share/Steam/appcache/librarycache/620_library_600x900.jpg"),
    620
  );
  assert.equal(extractAppIdFromImageUrl("https://example.com/unknown.png"), null);
});

test("extractAppIdFromProps reads direct and nested app overview properties", () => {
  assert.equal(extractAppIdFromProps({ appid: 1091500 }), 1091500);
  assert.equal(
    extractAppIdFromProps({ overview: { unAppID: "292030" } }),
    292030
  );
  assert.equal(extractAppIdFromProps({ app: { appId: 367520 } }), 367520);
  assert.equal(extractAppIdFromProps({ title: "Settings" }), null);
});

test("isNonSteamAppId detects non-Steam shortcut unsigned 32-bit IDs", () => {
  assert.equal(isNonSteamAppId(413150), false);
  assert.equal(isNonSteamAppId(2147483648), true);
  assert.equal(isNonSteamAppId(3012345678), true);
  assert.equal(isNonSteamAppId(0), true);
});

test("isLikelyLibraryCardElement and findCardElementFromNode work across windows without HTMLElement instanceof", () => {
  const mockImg = {
    nodeType: 1,
    tagName: "IMG",
    getAttribute: (name) =>
      name === "src"
        ? "https://steamloopback.host/assets/1245620_library_600x900.jpg"
        : null,
    currentSrc: "",
  };

  const mockCard = {
    nodeType: 1,
    tagName: "DIV",
    parentElement: null,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ width: 180, height: 270, left: 40, top: 120, right: 220, bottom: 390 }),
    querySelector: (sel) => (sel === "img" ? mockImg : null),
    querySelectorAll: (sel) => (sel === "img" ? [mockImg] : []),
  };

  const mockInnerFocusRing = {
    nodeType: 1,
    tagName: "DIV",
    parentElement: mockCard,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ width: 20, height: 20, left: 40, top: 120, right: 60, bottom: 140 }),
    querySelector: () => null,
    querySelectorAll: () => [],
  };

  assert.equal(isLikelyLibraryCardElement(mockCard), true);
  assert.equal(isLikelyLibraryCardElement(mockInnerFocusRing), false);

  const found = findCardElementFromNode(mockInnerFocusRing);
  assert.ok(found !== null);
  assert.equal(found.element, mockCard);
  assert.equal(found.appId, 1245620);
});

test("extractAppIdFromImageUrl matches Steam query-string loopback asset URLs", () => {
  assert.equal(
    extractAppIdFromImageUrl("https://steamloopback.host/assets/242760/library_600x900.jpg?c=2027507519"),
    242760
  );
});

test("extractAppIdFromCard reads child app.appid fiber and allows 4K card sizes", () => {
  const childImgWithFiber = {
    nodeType: 1,
    tagName: "IMG",
    getAttribute: () => null,
    currentSrc: "",
    __reactFiber$abc123: {
      memoizedProps: {
        app: { appid: 242760, display_name: "The Forest" },
      },
      return: null,
    },
  };

  const largeCard4K = {
    nodeType: 1,
    tagName: "DIV",
    ownerDocument: { defaultView: { innerWidth: 3840, innerHeight: 2160 } },
    parentElement: null,
    firstElementChild: childImgWithFiber,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ width: 720, height: 500, left: 100, top: 100, right: 820, bottom: 600 }),
    querySelector: (sel) => (sel === "img" ? childImgWithFiber : null),
    querySelectorAll: (sel) => (sel === "img" ? [childImgWithFiber] : []),
  };

  assert.equal(isLikelyLibraryCardElement(largeCard4K), true);
  assert.equal(extractAppIdFromCard(largeCard4K), 242760);
});

test("mapSteamReviewScoreToDesc maps Steam 0-9 enum values to review labels", () => {
  assert.equal(mapSteamReviewScoreToDesc(9), "Overwhelmingly Positive");
  assert.equal(mapSteamReviewScoreToDesc(8), "Very Positive");
  assert.equal(mapSteamReviewScoreToDesc(5), "Mixed");
  assert.equal(mapSteamReviewScoreToDesc(1), "Overwhelmingly Negative");
  assert.equal(mapSteamReviewScoreToDesc(0), null);
  assert.equal(mapSteamReviewScoreToDesc(null), null);
});

test("formatHltbHours and getHltbTimes support all config modes", () => {
  assert.equal(formatHltbHours(0.75), "45m");
  assert.equal(formatHltbHours(26.4), "26.5h");
  assert.equal(formatHltbHours(53.1), "53h");

  const sampleHltb = {
    status: "ok",
    gameName: "Elden Ring",
    mainHours: 59.8,
    mainExtraHours: 101.2,
    completionistHours: 134.6,
    allStylesHours: 98.0,
    cached: false,
  };

  const main = { label: "Main story", time: "60h" };
  const extra = { label: "Main + extras", time: "101h" };
  const completionist = { label: "Completionist", time: "134.5h" };
  assert.deepEqual(getHltbTimes(sampleHltb, "off"), []);
  assert.deepEqual(getHltbTimes(null, "all"), []);
  assert.deepEqual(getHltbTimes({ ...sampleHltb, status: "not_found" }, "all"), []);
  assert.deepEqual(getHltbTimes({status: "ok", mainHours: 8}, "completionist"), []);
  assert.deepEqual(getHltbTimes(sampleHltb, "main"), [main]);
  assert.deepEqual(getHltbTimes(sampleHltb, "main_extra"), [extra]);
  assert.deepEqual(getHltbTimes(sampleHltb, "completionist"), [completionist]);
  assert.deepEqual(getHltbTimes(sampleHltb, "all"), [main, extra, completionist]);
  assert.deepEqual(getHltbTimes({ ...sampleHltb, mainExtraHours: null }, "all"), [main, completionist]);
  assert.deepEqual(getHltbTimes({ status: "ok", allStylesHours: 98 }, "all"), [{ label: "All styles", time: "98h" }]);
});

test("Badge helpers and mute shortcut mappings work accurately", () => {

  assert.deepEqual(getDeckBadgeInfo(3), { label: "Deck Verified", tone: "verified" });
  assert.deepEqual(getDeckBadgeInfo(2), { label: "Deck Playable", tone: "playable" });
  assert.deepEqual(getDeckBadgeInfo(1), { label: "Deck Unsupported", tone: "unsupported" });
  assert.equal(getDeckBadgeInfo(0), null);

  assert.deepEqual(getProtonDbBadgeInfo("platinum"), {
    label: "ProtonDB Platinum",
    tier: "platinum",
  });
  assert.equal(getProtonDbBadgeInfo("unknown"), null);

  assert.equal(getMuteShortcutButtonCode("y"), 4);
  assert.equal(getMuteShortcutButtonCode("l3"), 15);
  assert.equal(getMuteShortcutButtonCode("none"), null);
  assert.equal(getMuteShortcutLabel("y"), "Y");
  assert.equal(getMuteShortcutLabel("l3"), "L3");
  assert.equal(getMuteShortcutLabel("none"), null);
});

test("AsyncLruCache clear prevents in-flight fetches from repopulating stale values", async () => {
  const cache = new AsyncLruCache({
    maxEntries: 10,
    shouldCache: (v) => v.status === "ok" || v.status === "not_found",
  });

  let resolveFirst;
  const firstPromise = cache.getOrFetch(
    413150,
    () =>
      new Promise((resolve) => {
        resolveFirst = resolve;
      })
  );

  // Clearing while the request is still in flight invalidates its generation
  cache.clear();
  resolveFirst({ status: "not_found" });
  const firstRes = await firstPromise;
  assert.equal(firstRes.status, "not_found");
  assert.equal(cache.size, 0);

  // Subsequent fetch runs fresh and caches the new value
  let calls = 0;
  const secondRes = await cache.getOrFetch(413150, async () => {
    calls += 1;
    return { status: "ok", title: "Stardew Valley" };
  });
  assert.equal(calls, 1);
  assert.equal(secondRes.status, "ok");
  assert.equal(cache.size, 1);

  const thirdRes = await cache.getOrFetch(413150, async () => {
    calls += 1;
    return { status: "ok", title: "Should not refetch" };
  });
  assert.equal(calls, 1);
  assert.equal(thirdRes.title, "Stardew Valley");
});

test("AsyncLruCache expires entries and retries null results sooner", async () => {
  let nowMs = 1_000_000;
  const cache = new AsyncLruCache({
    maxEntries: 10,
    now: () => nowMs,
    getTtlMs: (val) => (val === null ? 15_000 : 120_000),
  });

  // Null lookup is cached briefly, then retried after 15s
  let nullCalls = 0;
  const firstNull = await cache.getOrFetch(620, async () => {
    nullCalls += 1;
    return null;
  });
  assert.equal(firstNull, null);
  assert.equal(nullCalls, 1);

  nowMs += 10_000;
  await cache.getOrFetch(620, async () => {
    nullCalls += 1;
    return { achieved: 1, total: 50, percent: 2 };
  });
  assert.equal(nullCalls, 1);

  nowMs += 5_000;
  const recovered = await cache.getOrFetch(620, async () => {
    nullCalls += 1;
    return { achieved: 1, total: 50, percent: 2 };
  });
  assert.equal(nullCalls, 2);
  assert.deepEqual(recovered, { achieved: 1, total: 50, percent: 2 });

  // Valid progress is cached for 2 minutes, then refreshes after expiry
  nowMs += 60_000;
  const stillCached = await cache.getOrFetch(620, async () => {
    nullCalls += 1;
    return { achieved: 5, total: 50, percent: 10 };
  });
  assert.equal(nullCalls, 2);
  assert.deepEqual(stillCached, { achieved: 1, total: 50, percent: 2 });

  nowMs += 60_000;
  const refreshed = await cache.getOrFetch(620, async () => {
    nullCalls += 1;
    return { achieved: 5, total: 50, percent: 10 };
  });
  assert.equal(nullCalls, 3);
  assert.deepEqual(refreshed, { achieved: 5, total: 50, percent: 10 });

  // Explicit per-app delete forces immediate refresh (e.g. after launching the game)
  cache.delete(620);
  const afterPlay = await cache.getOrFetch(620, async () => {
    nullCalls += 1;
    return { achieved: 6, total: 50, percent: 12 };
  });
  assert.equal(nullCalls, 4);
  assert.deepEqual(afterPlay, { achieved: 6, total: 50, percent: 12 });
});

test("clampMediaAspectRatio and computeMediaAspectRatio match trailer aspect ratios cleanly", () => {
  assert.equal(clampMediaAspectRatio(16 / 9), 16 / 9);
  assert.equal(clampMediaAspectRatio(4 / 3), 4 / 3);
  assert.equal(clampMediaAspectRatio(1), 1);
  assert.equal(clampMediaAspectRatio(2.39), 2.39);
  assert.equal(clampMediaAspectRatio(9 / 16), 1);
  assert.equal(clampMediaAspectRatio(3.5), 2.5);
  assert.equal(clampMediaAspectRatio(NaN), 16 / 9);

  assert.ok(Math.abs(computeMediaAspectRatio(1280, 720) - 16 / 9) < 0.001);
  assert.ok(Math.abs(computeMediaAspectRatio(640, 480) - 4 / 3) < 0.001);
  assert.ok(Math.abs(computeMediaAspectRatio(1920, 800) - 2.4) < 0.001);
  assert.equal(computeMediaAspectRatio(0, 0), 16 / 9);
  assert.equal(computeMediaAspectRatio(16, 16), 16 / 9);
});

test("video height follows the actual inspector width and intrinsic trailer ratio", () => {
  assert.deepEqual(mediaFrameSize(384, 704, null), { width: 384, height: 216 });
  assert.deepEqual(mediaFrameSize(640, 624, computeMediaAspectRatio(1280, 720)), { width: 640, height: 360 });
  assert.deepEqual(mediaFrameSize(560, 520, computeMediaAspectRatio(640, 480)), { width: 560, height: 420 });
  assert.deepEqual(mediaFrameSize(480, 510, computeMediaAspectRatio(1920, 800)), { width: 480, height: 200 });
  const tall = mediaFrameSize(640, 624, computeMediaAspectRatio(720, 1280));
  assert.equal(tall.width / tall.height, 9 / 16);
  assert.ok(tall.height < 624);
});

test("keyboard hints follow the actions that are available for the current media", () => {
  const game = { status: "ok", trailer: { mp4Url: "a" }, screenshots: ["a", "b"] };
  const labels = media => [getShortcutLabel(media.mute, MUTE_KEY), getShortcutLabel(media.cycle, MEDIA_KEY)];
  assert.equal(getShortcutLabel("l3", PREVIEW_KEY), "F10");
  assert.deepEqual(labels(mediaState(game, DEFAULT_SETTINGS, 0)), ["F5", "F11"]);
  assert.deepEqual(labels(mediaState(game, { ...DEFAULT_SETTINGS, reduceMotion: true }, 0)), [null, "F11"]);
  assert.deepEqual(labels(mediaState(game, DEFAULT_SETTINGS, 0, false, true)), [null, null]);
});

test("generic shortcut helpers format cleanly", () => {
  assert.equal(getShortcutButtonCode("r3"), 16);
  assert.equal(getShortcutLabel("r3"), "R3");
});

test("buildSplitActiveCss never shifts relative containers off-screen with right offset", () => {
  const css = buildSplitActiveCss();

  // Regression guard: setting `right: var(--dlp-split-width)` on a `position: relative`
  // container pushes Steam's Library off the left edge of the screen, leaving a black viewport.
  assert.ok(!/right:\s*var\(--dlp-split-width/.test(css));

  // Flow containers must stay left-aligned without standalone left/right offsets
  const flowBlockMatch = css.match(/\[data-dlp-split-host="flow"\]\s*\{([^}]+)\}/);
  assert.ok(flowBlockMatch);
  assert.ok(!/(^|[;\s])right\s*:/.test(flowBlockMatch[1]));
  assert.ok(!/(^|[;\s])left\s*:/.test(flowBlockMatch[1]));
  assert.ok(flowBlockMatch[1].includes("margin-left: 0 !important;"));
  assert.ok(flowBlockMatch[1].includes("margin-right: auto !important;"));

  // Absolute containers pin left: 0 and clear right: auto
  const absBlockMatch = css.match(/\[data-dlp-split-host="abs"\]\s*\{([^}]+)\}/);
  assert.ok(absBlockMatch);
  assert.ok(absBlockMatch[1].includes("left: 0 !important;"));
  assert.ok(absBlockMatch[1].includes("right: auto !important;"));

  // Top Header bar gets a single unified background across full viewport width
  assert.ok(css.includes(`[${SPLIT_HEADER_ATTR}="1"]`));
});

test("resolveSplitHostElement targets single safe container and prefers innermost scrollable fallback", () => {
  const styles = new Map();
  const makeEl = ({
    id = "",
    className = "",
    rect = { left: 0, top: 48, width: 1280, height: 704 },
    position = "relative",
    overflowY = "visible",
    parentElement = null,
    children = [],
    attrs = {},
  }) => {
    const el = {
      id,
      tagName: "DIV",
      className,
      parentElement,
      getBoundingClientRect: () => rect,
      getAttribute: (k) => attrs[k] ?? null,
      contains: (node) => {
        let cur = node;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      closest: (selector) => {
        const cls = selector.startsWith(".") ? selector.slice(1) : "";
        let cur = el;
        while (cur) {
          if (
            cls &&
            typeof cur.className === "string" &&
            cur.className.split(/\s+/).includes(cls)
          ) {
            return cur;
          }
          cur = cur.parentElement;
        }
        return null;
      },
    };
    styles.set(el, { position, overflowY });
    for (const child of children) {
      child.parentElement = el;
    }
    return el;
  };

  const portalRoot = makeEl({
    id: "decky-library-preview-root",
    rect: { left: 0, top: 0, width: 1280, height: 800 },
    position: "fixed",
  });
  const body = makeEl({
    id: "body",
    rect: { left: 0, top: 0, width: 1280, height: 800 },
  });
  portalRoot.parentElement = body;

  const reactRoot = makeEl({
    id: "root",
    className: "BasicUiRoot",
    rect: { left: 0, top: 0, width: 1280, height: 800 },
    position: "absolute",
    parentElement: body,
  });
  const outerShell = makeEl({
    className: "BasicHome",
    rect: { left: 0, top: 0, width: 1280, height: 800 },
    position: "relative",
    overflowY: "auto",
    parentElement: reactRoot,
  });
  const libraryContainer = makeEl({
    className: "GamepadLibrary_abc",
    rect: { left: 0, top: 48, width: 1280, height: 704 },
    position: "relative",
    parentElement: outerShell,
  });
  const innerScroll = makeEl({
    className: "TabContentsScroll",
    rect: { left: 0, top: 96, width: 1280, height: 656 },
    position: "relative",
    overflowY: "auto",
    parentElement: libraryContainer,
  });
  const card = makeEl({
    className: "AppCard",
    rect: { left: 40, top: 120, width: 180, height: 270 },
    parentElement: innerScroll,
  });

  const spDoc = {
    body,
    documentElement: makeEl({ id: "html" }),
    getElementById: (id) =>
      id === "decky-library-preview-root" ? portalRoot : null,
    querySelector: () => null,
    defaultView: {
      getComputedStyle: (el) => styles.get(el) ?? { position: "static", overflowY: "visible" },
    },
  };

  // Library route: selects GamepadLibrary (never BasicHome or #root)
  const libHost = resolveSplitHostElement(
    card,
    spDoc,
    ["GamepadLibrary_abc"],
    1280,
    "decky-library-preview-root"
  );
  assert.equal(libHost, libraryContainer);
  assert.equal(classifySplitHostMode(libHost, spDoc), "flow");

  // Non-library route (no preferred class match): picks INNERMOST scrollable container, not outerShell
  const fallbackHost = resolveSplitHostElement(
    card,
    spDoc,
    ["OtherClass"],
    1280,
    "decky-library-preview-root"
  );
  assert.equal(fallbackHost, innerScroll);

  // Already-narrowed host remains eligible during active split session (prevents oscillation)
  const shrunkHost = makeEl({
    className: "GamepadLibrary_abc",
    rect: { left: 0, top: 48, width: 820, height: 704 },
    position: "absolute",
    parentElement: outerShell,
    attrs: { [SPLIT_HOST_ATTR]: "abs" },
  });
  const cardInShrunk = makeEl({
    className: "AppCard",
    rect: { left: 40, top: 120, width: 180, height: 270 },
    parentElement: shrunkHost,
  });
  const stillSelected = resolveSplitHostElement(
    cardInShrunk,
    spDoc,
    ["GamepadLibrary_abc"],
    1280,
    "decky-library-preview-root"
  );
  assert.equal(stillSelected, shrunkHost);
  assert.equal(classifySplitHostMode(shrunkHost, spDoc), "abs");
});

test("resolveSteamChromeMetrics unifies top Header and finds empty bottom BasicFooter slot", () => {
  const makeNode = ({
    id = "",
    tagName = "DIV",
    className = "",
    textContent = "",
    rect = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 },
    children = [],
    parentElement = null,
  }) => {
    const fullRect = {
      ...rect,
      right: rect.right ?? rect.left + rect.width,
      bottom: rect.bottom ?? rect.top + rect.height,
    };
    const node = {
      id,
      tagName,
      className,
      textContent,
      children,
      parentElement,
      getBoundingClientRect: () => fullRect,
      contains: (target) => {
        let cur = target;
        while (cur) {
          if (cur === node) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      querySelector: (selector) => {
        const cls = selector.startsWith(".") ? selector.slice(1) : "";
        const queue = [...children];
        while (queue.length > 0) {
          const cur = queue.shift();
          if (cls && cur.className.split(/\s+/).includes(cls)) {
            return cur;
          }
          queue.push(...cur.children);
        }
        return null;
      },
    };
    for (const c of children) {
      c.parentElement = node;
    }
    return node;
  };

  const portalRoot = makeNode({
    id: "decky-library-preview-root",
    rect: { left: 0, top: 0, width: 1280, height: 800 },
  });
  const body = makeNode({ id: "body", rect: { left: 0, top: 0, width: 1280, height: 800 } });
  portalRoot.parentElement = body;

  // Top Header (40px tall) wrapping left Search box and right Status icons
  const searchBox = makeNode({
    className: "SearchAndTitleContainer_xyz",
    textContent: "Search",
    rect: { left: 16, top: 0, width: 320, height: 40 },
  });
  const statusIcons = makeNode({
    className: "StatusIcons",
    textContent: "19:01 85%",
    rect: { left: 1080, top: 0, width: 184, height: 40 },
  });
  const headerBar = makeNode({
    className: "HeaderBar_xyz",
    rect: { left: 0, top: 0, width: 1280, height: 40 },
    children: [searchBox, statusIcons],
    parentElement: body,
  });

  // Bottom BasicFooter (40px tall) with explicit empty Spacer between STEAM MENU and FooterLegend
  const steamMenuBtn = makeNode({
    className: "SteamMenuBtn",
    textContent: "STEAM MENU",
    rect: { left: 16, top: 760, width: 132, height: 40 },
  });
  const spacer = makeNode({
    className: "Spacer_abc",
    textContent: "",
    rect: { left: 156, top: 760, width: 584, height: 40 },
  });
  const legendBtnA = makeNode({
    className: "LegendItem",
    textContent: "A Select",
    rect: { left: 760, top: 760, width: 110, height: 40 },
  });
  const legendBtnB = makeNode({
    className: "LegendItem",
    textContent: "B Back",
    rect: { left: 886, top: 760, width: 100, height: 40 },
  });
  const footerLegend = makeNode({
    className: "FooterLegend_abc",
    rect: { left: 740, top: 760, width: 360, height: 40 },
    children: [legendBtnA, legendBtnB],
  });
  const qamBtn = makeNode({
    className: "QuickAccessBtn",
    textContent: "QUICK ACCESS",
    rect: { left: 1110, top: 760, width: 154, height: 40 },
  });
  const basicFooter = makeNode({
    className: "BasicFooter_abc",
    rect: { left: 0, top: 760, width: 1280, height: 40 },
    children: [steamMenuBtn, spacer, footerLegend, qamBtn],
    parentElement: body,
  });
  const qamFooter = makeNode({
    className: "BasicFooter_abc QuickAccessFooter_abc",
    rect: { left: 880, top: 760, width: 400, height: 40 },
    parentElement: body,
  });

  const spDoc = {
    body,
    documentElement: makeNode({ id: "html" }),
    getElementById: (id) => (id === "decky-library-preview-root" ? portalRoot : null),
    querySelector: (sel) => (sel === ".SearchAndTitleContainer_xyz" ? searchBox : null),
    querySelectorAll: (sel) => {
      if (sel === ".BasicFooter_abc") return [qamFooter, basicFooter];
      return [];
    },
  };

  assert.equal(
    resolveSplitHeaderElement(
      spDoc,
      ["SearchAndTitleContainer_xyz"],
      1280,
      "decky-library-preview-root"
    ),
    headerBar
  );

  const metrics = resolveSteamChromeMetrics(
    spDoc,
    {
      headerAnchorClasses: ["SearchAndTitleContainer_xyz"],
      footerClasses: ["BasicFooter_abc"],
      quickAccessFooterClasses: ["QuickAccessFooter_abc"],
      footerSpacerClasses: ["Spacer_abc"],
      footerLegendClasses: ["FooterLegend_abc"],
    },
    1280,
    800,
    "decky-library-preview-root"
  );

  assert.equal(metrics.headerEl, headerBar);
  assert.equal(metrics.headerHeight, 40);
  assert.equal(metrics.footerHeight, 40);
  assert.deepEqual(metrics.footerHintsSlot, {
    left: 164,
    top: 760,
    width: 568,
    height: 40,
  });

  // Also test flex-grow FooterLegend WITHOUT a Spacer element (gap computed from leaf items)
  const flexLegend = makeNode({
    className: "FooterLegend_abc",
    rect: { left: 156, top: 760, width: 950, height: 40 },
    children: [
      makeNode({
        className: "LegendItem",
        textContent: "A Select",
        rect: { left: 790, top: 760, width: 120, height: 40 },
      }),
      makeNode({
        className: "LegendItem",
        textContent: "B Back",
        rect: { left: 930, top: 760, width: 120, height: 40 },
      }),
    ],
  });
  const footerNoSpacer = makeNode({
    className: "BasicFooter_abc",
    rect: { left: 0, top: 760, width: 1280, height: 40 },
    children: [steamMenuBtn, flexLegend, qamBtn],
  });
  const flexSlot = computeFooterHintsSlot(
    footerNoSpacer,
    ["Spacer_abc"],
    ["FooterLegend_abc"]
  );
  assert.ok(flexSlot !== null);
  assert.equal(flexSlot.top, 760);
  assert.equal(flexSlot.height, 40);
  assert.ok(flexSlot.left >= 150 && flexSlot.left + flexSlot.width <= 790);
});

test("preview opens only on enabled Home and Library browsing routes", () => {
  const settings = { enabled: true, showOnHome: true, showOnLibrary: true };
  for (const path of ["/", "/home", "/library/home", "/library", "/library/collection/42", "/library/tab/installed", "/library/all/?tab=1"]) {
    assert.equal(isPreviewAllowedOnRoute(path, settings), true, path);
  }
  for (const path of ["", "/index.html", "/wishlist", "/library/app/42", "/store/home", "/library/settings", "/library/wishlist", "/other/library"]) {
    assert.equal(isPreviewAllowedOnRoute(path, settings), false, path);
  }
  assert.equal(isPreviewAllowedOnRoute("/library/home", { ...settings, showOnHome: false }), false);
  assert.equal(isPreviewAllowedOnRoute("/library", { ...settings, showOnLibrary: false }), false);
});

test("adaptive trailer cap respects physical size and resolution limits", () => {
  const levels = [240, 360, 480, 480, 720, 1080].map(height => ({ height }));
  assert.equal(trailerLevelCap(levels, 720, 214), 0);
  assert.equal(trailerLevelCap(levels, 720, 400), 3);
  assert.equal(trailerLevelCap(levels, 480, 800), 3);
  assert.equal(trailerLevelCap(levels, 720, 0), 4);
  assert.equal(trailerLevelCap([{ height: 720 }], 360, 220), 0);
  assert.equal(trailerLevelCap([{ height: 0 }], 480, 200), 0);
});

// Steam's modal overlay, as the React 19 client builds it for a game's context menu.
function steamOverlayTree() {
  const doc = { defaultView: { getComputedStyle: el => el.style } };
  const node = (parent, { classes = [], style = {}, rect = [1280, 800] } = {}) => ({
    parentElement: parent,
    ownerDocument: doc,
    classList: { contains: name => classes.includes(name) },
    style: { position: "static", zIndex: "auto", ...style },
    getBoundingClientRect: () => ({ width: rect[0], height: rect[1] }),
    contains(target) {
      for (let cur = target; cur; cur = cur.parentElement) if (cur === this) return true;
      return false;
    },
  });
  doc.documentElement = node(null);
  doc.body = node(doc.documentElement);
  const app = node(doc.body);
  const full = node(app, { classes: ["FullModalOverlay"], style: { position: "fixed", zIndex: "1500" } });
  const backdrop = node(full, { classes: ["ModalOverlayContent", "ModalOverlayBackground"],
    style: { position: "fixed", zIndex: "7" } });
  const dialog = node(full, { style: { position: "fixed" } });
  const content = node(dialog, { classes: ["ModalOverlayContent", "active"], style: { position: "fixed", zIndex: "10" } });
  const menu = node(content, { classes: ["BasicUIContextMenu"], style: { position: "absolute" } });
  return { doc, node, app, full, backdrop, content, menu };
}

test("Steam's context menu is told apart from the dialogs that should close the preview", () => {
  const { doc, node, app, full, backdrop, content, menu } = steamOverlayTree();
  const hiddenMenu = node(app, { rect: [0, 0] });
  const queries = [];
  doc.querySelectorAll = selector => (queries.push(selector), [hiddenMenu, menu]);
  assert.equal(findOpenContextMenu(doc, ["Hashed_Menu"]), menu);
  assert.equal(queries[0], ".BasicUIContextMenu, .Hashed_Menu");
  doc.querySelectorAll = () => [hiddenMenu];
  assert.equal(findOpenContextMenu(doc), null);
  doc.querySelectorAll = selector => {
    if (selector !== ".BasicUIContextMenu") throw new SyntaxError("invalid selector");
    return [menu];
  };
  assert.equal(findOpenContextMenu(doc, ["-5bad"]), menu);

  const hiddenOverlay = node(app, { classes: ["FullModalOverlay"], rect: [0, 0] });
  const overlays = [hiddenOverlay, full, backdrop, content];
  doc.querySelectorAll = () => overlays;
  assert.equal(findBlockingOverlay(doc, menu), null);
  // Without a menu, the same overlay is a dialog.
  assert.equal(findBlockingOverlay(doc, null), full);
  // A dialog left open under the menu still counts.
  const dialogBelow = node(full, { classes: ["ModalOverlayContent", "inactive"] });
  overlays.push(dialogBelow);
  assert.equal(findBlockingOverlay(doc, menu), dialogBelow);
});

test("the preview goes just under the layer that paints Steam's context menu", () => {
  const { app, full, menu } = steamOverlayTree();
  assert.equal(layerBelow(menu), 1499);
  // An outer stacking context decides the layer for everything inside it.
  app.style = { position: "relative", zIndex: "3000" };
  assert.equal(layerBelow(menu), 2999);
  app.style = { position: "static", zIndex: "auto", transform: "translateZ(0)" };
  assert.equal(layerBelow(menu), 1499);
  app.style = { position: "static", zIndex: "auto" };
  full.style = { position: "fixed", zIndex: "1" };
  assert.equal(layerBelow(menu), 0);
  assert.equal(layerBelow(null), 1499);
  menu.ownerDocument = { defaultView: { getComputedStyle() { throw new Error("detached"); } } };
  assert.equal(layerBelow(menu), 1499);
});

import { inspectorScale, resolveSplitWidth } from "../src/utils/positioning.ts";

test("Auto width follows screen size and scales type without changing fixed widths", () => {
  for (const [width, expected] of [[800, 280], [1280, 384], [1920, 576], [3840, 760]]) {
    const pos = computeSplitInspectorPosition({ width, height: 1080 }, DEFAULT_SETTINGS);
    assert.equal(resolveSplitWidth(DEFAULT_SETTINGS, width), expected);
    assert.equal(pos.width, expected);
    assert.equal(pos.left + pos.width, width);
  }
  assert.equal(resolveSplitWidth({ autoWidth: false, splitWidth: 520 }, 1920), 520);
  assert.equal(inspectorScale(280), 1);
  assert.equal(inspectorScale(380), 1);
  assert.equal(inspectorScale(570), 1.5);
  assert.equal(inspectorScale(560, 600), 1);
  assert.equal(inspectorScale(900), 2);
});

test("the percentage slider sizes the card and Steam split together without changing fixed width", () => {
  const options = { autoWidth: true, autoWidthPercent: 37, splitWidth: 460 };
  for (const width of [1280, 1366, 1920]) {
    const expected = Math.round(width * .37);
    const pos = computeSplitInspectorPosition({ width, height: 800 }, options);
    assert.equal(pos.width, expected);
    assert.equal(pos.left, width - resolveSplitWidth(options, width));
  }
  assert.equal(resolveSplitWidth({ ...options, autoWidth: false }, 1280), 460);
  assert.equal(resolveSplitWidth({ ...options, autoWidthMax: 1023 }, 3840), 1023);
  assert.equal(resolveSplitWidth({ ...options, autoWidthMax: 1920 }, 3840), 1421);
  assert.equal(resolveSplitWidth({ ...options, autoWidthMax: 180 }, 1280), 280);
  assert.equal(resolveSplitWidth({ ...options, autoWidthMax: NaN }, 3840), 760);
  assert.equal(resolveSplitWidth({ ...options, autoWidthPercent: 1 }, 1600), 320);
  assert.equal(resolveSplitWidth({ ...options, autoWidthPercent: 90 }, 1280), 640);
  assert.equal(resolveSplitWidth({ ...options, autoWidthPercent: NaN }, 1280), 384);
});

import {
  dashMpdToHlsPlaylists,
  parseIsoDuration,
  resolveDashAv1Url,
  selectTrailerSources,
} from "../src/utils/dashToHls.ts";

test("parseIsoDuration parses Steam MPD durations and rejects invalid values", () => {
  assert.equal(parseIsoDuration("PT3M2.0S"), 182);
  assert.equal(parseIsoDuration("PT57.8S"), 57.8);
  assert.equal(parseIsoDuration("PT1H2M3.5S"), 3723.5);
  assert.equal(parseIsoDuration("PT30.0S"), 30);
  assert.equal(parseIsoDuration("PT"), null);
  assert.equal(parseIsoDuration("PT0S"), null);
  assert.equal(parseIsoDuration("invalid"), null);
  assert.equal(parseIsoDuration(null), null);
});

test("resolveDashAv1Url uses explicit dashAv1Url or derives sibling AV1 manifest for cached previews", () => {
  assert.equal(
    resolveDashAv1Url({
      name: "Explicit",
      thumbnail: null,
      hlsUrl: "https://cdn.example/hls_264_master.m3u8",
      dashUrl: "https://cdn.example/dash_h264.mpd",
      dashAv1Url: "https://cdn.example/custom/dash_av1.mpd?t=9",
      mp4Url: null,
      webmUrl: null,
    }),
    "https://cdn.example/custom/dash_av1.mpd?t=9"
  );
  assert.equal(
    resolveDashAv1Url({
      name: "Cached dash",
      thumbnail: null,
      hlsUrl: "https://cdn.example/123/hls_264_master.m3u8?t=5",
      dashUrl: "https://cdn.example/123/dash_h264.mpd?t=5",
      mp4Url: null,
      webmUrl: null,
    }),
    "https://cdn.example/123/dash_av1.mpd?t=5"
  );
  assert.equal(
    resolveDashAv1Url({
      name: "Cached hls only",
      thumbnail: null,
      hlsUrl: "https://cdn.example/123/hls_264_master.m3u8?t=5",
      dashUrl: null,
      mp4Url: null,
      webmUrl: null,
    }),
    "https://cdn.example/123/dash_av1.mpd?t=5"
  );
  assert.equal(
    resolveDashAv1Url({
      name: "Non-Steam URL",
      thumbnail: null,
      hlsUrl: "https://cdn.example/custom.m3u8",
      dashUrl: "https://cdn.example/custom.mpd",
      mp4Url: null,
      webmUrl: null,
    }),
    null
  );
});

test("selectTrailerSources prefers AV1 DASH when H.264 MSE is unsupported and keeps HLS first otherwise", () => {
  const trailer = {
    name: "Trailer",
    thumbnail: null,
    hlsUrl: "https://video.akamai.steamstatic.com/store_trailers/1/2/hls_264_master.m3u8?t=1",
    dashUrl: "https://video.akamai.steamstatic.com/store_trailers/1/2/dash_h264.mpd?t=1",
    dashAv1Url: "https://video.akamai.steamstatic.com/store_trailers/1/2/dash_av1.mpd?t=1",
    mp4Url: null,
    webmUrl: null,
  };

  // Linux CEF without H.264 decode: AV1 DASH is attempted immediately before H.264 HLS
  const noH264 = { isTypeSupported: (mime) => mime.includes("av01.") };
  assert.deepEqual(selectTrailerSources(trailer, noH264), [
    { kind: "dash", url: trailer.dashAv1Url },
    { kind: "hls", url: trailer.hlsUrl },
  ]);

  // Steam Deck / clients with H.264 decode: H.264 HLS stays first with AV1 DASH as fallback
  const withH264 = { isTypeSupported: (mime) => mime.includes("avc1.") || mime.includes("av01.") };
  assert.deepEqual(selectTrailerSources(trailer, withH264), [
    { kind: "hls", url: trailer.hlsUrl },
    { kind: "dash", url: trailer.dashAv1Url },
  ]);

  // mediaState also accepts AV1-only trailers
  const av1Only = { status: "ok", trailers: [{ dashAv1Url: trailer.dashAv1Url }], screenshots: ["s1"] };
  assert.equal(mediaState(av1Only, DEFAULT_SETTINGS, 0).trailer?.dashAv1Url, trailer.dashAv1Url);
});

test("dashMpdToHlsPlaylists converts Steam dash_av1.mpd into valid HLS v7 playlists", () => {
  const mpdUrl = "https://video.akamai.steamstatic.com/store_trailers/220/786885/hash/1749861546/dash_av1.mpd?t=1732069594";
  const mpdXml = `<?xml version='1.0' encoding='utf-8'?>
<MPD type="static" mediaPresentationDuration="PT57.8S" maxSegmentDuration="PT3.0S">
  <Period id="0" start="PT0.0S">
    <AdaptationSet id="0" contentType="video" frameRate="30000/1001">
      <Representation id="0" mimeType="video/mp4" codecs="av01.0.09M.08" bandwidth="5800000" width="1920" height="1080">
        <SegmentTemplate timescale="1000000" duration="3000000" initialization="dash_av1/init-stream$RepresentationID$.m4s" media="dash_av1/chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1" />
      </Representation>
      <Representation id="3" mimeType="video/mp4" codecs="av01.0.04M.08" bandwidth="1000000" width="640" height="360">
        <SegmentTemplate timescale="1000000" duration="3000000" initialization="dash_av1/init-stream$RepresentationID$.m4s" media="dash_av1/chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1" />
      </Representation>
    </AdaptationSet>
    <AdaptationSet id="1" contentType="audio" lang="eng">
      <Representation id="4" mimeType="audio/mp4" codecs="mp4a.40.2" bandwidth="192000">
        <SegmentTemplate timescale="1000000" duration="3000000" initialization="dash_av1/init-stream$RepresentationID$.m4s" media="dash_av1/chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1" />
      </Representation>
    </AdaptationSet>
    <AdaptationSet id="2" mimeType="image/avif" contentType="image">
      <SegmentTemplate media="$RepresentationID$/thumbnails-$Number%05d$.avif" duration="90" startNumber="1" />
      <Representation id="dash_thumbnails" bandwidth="0" width="1280" height="864" />
    </AdaptationSet>
  </Period>
</MPD>`;

  const av1AndAac = (mime) => mime.includes("av01.") || mime.includes("mp4a.40.2");
  const bundle = dashMpdToHlsPlaylists(mpdXml, mpdUrl, av1AndAac);
  assert.ok(bundle !== null);

  const master = bundle.playlists.get(bundle.masterUrl);
  assert.ok(master);
  assert.ok(master.includes('#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio"'));
  assert.ok(master.includes('CODECS="av01.0.09M.08,mp4a.40.2",RESOLUTION=1920x1080,FRAME-RATE=29.97,AUDIO="audio"'));
  assert.ok(master.includes('CODECS="av01.0.04M.08,mp4a.40.2",RESOLUTION=640x360,FRAME-RATE=29.97,AUDIO="audio"'));
  assert.ok(!master.includes("dash_thumbnails"));

  const video360Url = "https://video.akamai.steamstatic.com/store_trailers/220/786885/hash/1749861546/__dlp_dash_video_3.m3u8";
  const video360 = bundle.playlists.get(video360Url);
  assert.ok(video360);
  assert.ok(video360.includes('#EXT-X-MAP:URI="https://video.akamai.steamstatic.com/store_trailers/220/786885/hash/1749861546/dash_av1/init-stream3.m4s"'));
  assert.ok(video360.includes("dash_av1/chunk-stream3-00001.m4s"));
  assert.ok(video360.includes("#EXTINF:0.8,\nhttps://video.akamai.steamstatic.com/store_trailers/220/786885/hash/1749861546/dash_av1/chunk-stream3-00020.m4s"));
  assert.ok(!video360.includes("chunk-stream3-00021.m4s"));
  assert.ok(video360.endsWith("#EXT-X-ENDLIST"));

  // Unsupported audio is omitted so video still plays silently
  const av1Only = (mime) => mime.includes("av01.");
  const silentBundle = dashMpdToHlsPlaylists(mpdXml, mpdUrl, av1Only);
  assert.ok(silentBundle !== null);
  const silentMaster = silentBundle.playlists.get(silentBundle.masterUrl);
  assert.ok(silentMaster && !silentMaster.includes("EXT-X-MEDIA:TYPE=AUDIO"));
  assert.ok(silentMaster.includes('CODECS="av01.0.04M.08"'));

  // All video codecs unsupported returns null cleanly
  assert.equal(dashMpdToHlsPlaylists(mpdXml, mpdUrl, () => false), null);
});

test("dashMpdToHlsPlaylists handles SegmentTimeline templates and exact segment multiples", () => {
  const timelineMpd = `<MPD type="static">
    <Period id="0">
      <AdaptationSet contentType="video" mimeType="video/mp4">
        <SegmentTemplate timescale="1000" initialization="init-$RepresentationID$.m4s" media="seg-$RepresentationID$-$Time$.m4s">
          <SegmentTimeline><S t="0" d="2000" r="1"/><S d="1500"/></SegmentTimeline>
        </SegmentTemplate>
        <Representation id="v0" codecs="av01.0.04M.08" bandwidth="900000" width="640" height="360"/>
      </AdaptationSet>
    </Period>
  </MPD>`;
  const bundle = dashMpdToHlsPlaylists(timelineMpd, "https://cdn.example/t/manifest.mpd");
  assert.ok(bundle !== null);
  const video = bundle.playlists.get("https://cdn.example/t/__dlp_dash_video_v0.m3u8");
  assert.ok(video);
  assert.ok(video.includes("https://cdn.example/t/seg-v0-0.m4s"));
  assert.ok(video.includes("https://cdn.example/t/seg-v0-2000.m4s"));
  assert.ok(video.includes("#EXTINF:1.5,\nhttps://cdn.example/t/seg-v0-4000.m4s"));
});

test("on-demand mode with screenshots only starts on artwork and failed trailers release mute", () => {
  const slidesOnlyGame = { status: "ok", trailer: null, trailers: [], screenshots: ["s1", "s2"] };
  const onDemand = { ...DEFAULT_SETTINGS, playbackMode: "on_demand" };
  assert.deepEqual(mediaState(slidesOnlyGame, onDemand, 0).slides, []);
  assert.equal(mediaState(slidesOnlyGame, onDemand, 0).action, "View Screenshots");
  assert.deepEqual(mediaState(slidesOnlyGame, onDemand, 1).slides, ["s1", "s2"]);
  assert.equal(mediaState(slidesOnlyGame, onDemand, 1).slideStart, 0);
  assert.equal(mediaState(slidesOnlyGame, onDemand, 1).action, "Next Screenshot");
  assert.equal(mediaState(slidesOnlyGame, onDemand, 2).action, "Show Artwork");
  assert.equal(mediaState(slidesOnlyGame, onDemand, 3).action, "View Screenshots");

  const withTrailer = { status: "ok", trailers: [{ mp4Url: "a" }, { mp4Url: "b" }], screenshots: ["s1"] };
  const active = mediaState(withTrailer, DEFAULT_SETTINGS, 0, false, false, false);
  assert.equal(active.mute, "y");
  assert.equal(active.trailerLabel, "Trailer 1/2");
  const failed = mediaState(withTrailer, DEFAULT_SETTINGS, 0, false, false, true);
  assert.equal(failed.mute, "none");
  assert.equal(failed.trailerLabel, null);
});

test("footer hints layout avoids clipping in tight slots and falls back to the card", () => {
  assert.deepEqual(resolveFooterHintsLayout(164, DEFAULT_SETTINGS, false), { location: "card", compact: false });
  assert.deepEqual(resolveFooterHintsLayout(300, DEFAULT_SETTINGS, true), { location: "card", compact: false });
  assert.deepEqual(resolveFooterHintsLayout(300, DEFAULT_SETTINGS, false), { location: "footer", compact: true });
  assert.deepEqual(resolveFooterHintsLayout(520, DEFAULT_SETTINGS, true), { location: "footer", compact: false });
  assert.equal(compactMediaActionLabel("Play Trailer"), "Play");
  assert.equal(compactMediaActionLabel("Next Media"), "Next");
  assert.equal(compactMediaActionLabel("View Screenshots"), "Slides");
  assert.equal(compactMediaActionLabel("Show Artwork"), "Artwork");
});

test("binding remaps swap colliding shortcuts atomically and preserve deliberate Disabled choices", () => {
  const swapMute = resolveBindingChange(DEFAULT_SETTINGS, "toggleShortcut", "y");
  assert.deepEqual(swapMute.patch, { toggleShortcut: "y", muteShortcut: "r3" });
  assert.equal(swapMute.message, "Preview is now Y. Mute moved to R3.");

  const swapMedia = resolveBindingChange(DEFAULT_SETTINGS, "toggleShortcut", "l3");
  assert.deepEqual(swapMedia.patch, { toggleShortcut: "l3", mediaCycleShortcut: "r3" });
  assert.equal(swapMedia.message, "Preview is now L3. Media moved to R3.");

  const disableMute = resolveBindingChange(DEFAULT_SETTINGS, "muteShortcut", "none");
  assert.deepEqual(disableMute.patch, { muteShortcut: "none" });
  assert.equal(disableMute.message, null);

  // Moving a Disabled mute onto R3 (Preview) moves Preview to a free button instead of disabling Preview.
  const disabledMute = { ...DEFAULT_SETTINGS, muteShortcut: "none", mediaCycleShortcut: "l3", toggleShortcut: "r3" };
  const reassign = resolveBindingChange(disabledMute, "muteShortcut", "r3");
  assert.deepEqual(reassign.patch, { muteShortcut: "r3", toggleShortcut: "y" });
  assert.equal(reassign.message, "Mute is now R3. Preview moved to Y.");
});

test("portrait trailers cap at half the inspector height and review counts format cleanly", () => {
  const tall = mediaFrameSize(384, 704, computeMediaAspectRatio(720, 1280));
  assert.equal(tall.height, 352);
  assert.equal(tall.width / tall.height, 9 / 16);

  assert.equal(formatReviewCount(0), null);
  assert.equal(formatReviewCount(420), "420");
  assert.equal(formatReviewCount(12400), "12.4k");
  assert.equal(formatReviewCount(2000), "2k");
  assert.equal(formatReviewCount(1500000), "1.5m");
});
