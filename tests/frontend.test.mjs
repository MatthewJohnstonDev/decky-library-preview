import test from "node:test";
import { DEFAULT_SETTINGS } from "../src/types.ts";
import { mediaState } from "../src/utils/media.ts";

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
  computeAchievementProgress,
  formatAchievementSummary,
  formatDiskSizeCompact,
  formatHltbDisplay,
  formatHltbHours,
  formatLibraryStatusLabel,
  formatPlaytimeCompact,
  getDeckBadgeInfo,
  getMuteShortcutButtonCode,
  getMuteShortcutLabel,
  getProtonDbBadgeInfo,
  getShortcutButtonCode,
  getShortcutLabel,
  mapSteamReviewScoreToDesc,
} from "../src/utils/reviewHelpers.ts";
import { AsyncLruCache } from "../src/utils/memoryCache.ts";
import {
  clampMediaAspectRatio,
  computeMediaAspectRatio,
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

test("formatHltbHours and formatHltbDisplay support all config modes", () => {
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

  assert.equal(formatHltbDisplay(sampleHltb, "off"), null);
  assert.equal(formatHltbDisplay({status: "ok", mainHours: 8}, "completionist"), null);
  assert.equal(formatHltbDisplay(sampleHltb, "main"), "Main 60h");
  assert.equal(formatHltbDisplay(sampleHltb, "main_extra"), "Main+ 101h");
  assert.equal(formatHltbDisplay(sampleHltb, "completionist"), "100% 134.5h");
  assert.equal(
    formatHltbDisplay(sampleHltb, "all"),
    "Main 60h · Main+ 101h · 100% 134.5h"
  );
});

test("computeAchievementProgress and formatAchievementSummary compute X/Y and percentage accurately", () => {
  assert.equal(computeAchievementProgress(0, 0), null);
  assert.deepEqual(computeAchievementProgress(0, 40), {
    achieved: 0,
    total: 40,
    percent: 0,
  });
  assert.deepEqual(computeAchievementProgress(99, 100), {
    achieved: 99,
    total: 100,
    percent: 99,
  });
  assert.deepEqual(computeAchievementProgress(150, 50), {
    achieved: 50,
    total: 50,
    percent: 100,
  });
  assert.equal(
    formatAchievementSummary(computeAchievementProgress(12, 24)),
    "12 / 24 (50%)"
  );
  assert.equal(formatAchievementSummary(null), null);
});

test("Badge helpers and mute shortcut mappings work accurately", () => {

  assert.deepEqual(getDeckBadgeInfo(3), { label: "Deck Verified", tone: "verified" });
  assert.deepEqual(getDeckBadgeInfo(2), { label: "Deck Playable", tone: "playable" });
  assert.deepEqual(getDeckBadgeInfo(1), { label: "Unsupported", tone: "unsupported" });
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

test("AsyncLruCache expires achievement entries and retries null results sooner", async () => {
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

test("Library status and generic shortcut helpers format cleanly", () => {
  assert.equal(getShortcutButtonCode("r3"), 16);
  assert.equal(getShortcutLabel("r3"), "R3");
  assert.equal(formatLibraryStatusLabel({ isNonSteam: false }, true), null);
  assert.equal(formatLibraryStatusLabel({ isInstalled: true, minutesPlayedForever: 150,
    sizeOnDiskBytes: 512 * 1024 * 1024 }, true), "2.5h played · 512 MB");
  assert.equal(formatPlaytimeCompact(0), null);
  assert.equal(formatPlaytimeCompact(35), "35m played");
  assert.equal(formatPlaytimeCompact(150), "2.5h played");
  assert.equal(formatDiskSizeCompact(18.5 * 1024 * 1024 * 1024), "18.5 GB");

  assert.equal(
    formatLibraryStatusLabel({
      appId: 413150,
      displayName: "Stardew Valley",
      isNonSteam: false,
      isInstalled: true,
      sizeOnDiskBytes: 640 * 1024 * 1024,
      minutesPlayedForever: 0,
      reviewScoreDesc: null,
      reviewPercent: null,
      artworkCandidates: [],
    }),
    "Installed · 640 MB · Unplayed"
  );
  assert.equal(
    formatLibraryStatusLabel({
      appId: 1245620,
      displayName: "Elden Ring",
      isNonSteam: false,
      isInstalled: false,
      sizeOnDiskBytes: 0,
      minutesPlayedForever: 630,
      reviewScoreDesc: null,
      reviewPercent: null,
      artworkCandidates: [],
    }),
    "10.5h played"
  );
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
import { activityLabel, deckReasons, detailCapacity, gameFeatures, releaseLabel } from "../src/utils/gameDetails.ts";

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

test("optional rows leave three lines for the description and use available space when hidden", () => {
  for (const scale of [1, 1.5, 2]) {
    assert.equal(detailCapacity(50 * scale, scale, true), 0);
    assert.equal(detailCapacity(107 * scale, scale, true), 1);
    assert.equal(detailCapacity(108 * scale, scale, true), 2);
    assert.equal(detailCapacity(112 * scale, scale, false), 5);
  }
});

test("local play history handles midnight, missing timestamps, unplayed games and two-week totals", () => {
  const now = new Date(2026, 2, 30, 0, 10);
  const lastPlayedAt = new Date(2026, 2, 27, 23, 50).getTime() / 1000;
  assert.equal(activityLabel({ lastPlayedAt, minutesPlayedTwoWeeks: 90 }, now), "Last played 3 days ago · 1.5h in past 2 weeks");
  assert.equal(activityLabel({ lastPlayedAt: now / 1000 - 900, minutesPlayedTwoWeeks: 8 }, now), "Last played yesterday · 8m in past 2 weeks");
  assert.equal(activityLabel({ lastPlayedAt: now / 1000 }, now), "Last played today");
  assert.equal(activityLabel({ lastPlayedAt: 0, minutesPlayedTwoWeeks: 0 }, now), "");
  assert.equal(activityLabel({ lastPlayedAt: 4294967295 }, now), "");
});

test("features and dates fall back to Steam when a cached preview lacks new fields", () => {
  const local = { storeCategories: [1, 9, 18, 23, 44], releaseDate: 1456444800 };
  assert.deepEqual(gameFeatures({}, local), { controller: "partial", multiplayer: true, coOp: true,
    cloud: true, remote: true, dlc: 0 });
  assert.equal(gameFeatures({ categories: [28] }, local).controller, "full");
  assert.equal(gameFeatures({ controllerSupport: "partial", dlcCount: 3 }, null).dlc, 3);
  assert.equal(releaseLabel({ releaseDate: "26 Feb, 2016" }, local), "26 Feb, 2016");
  assert.match(releaseLabel({}, local), /2016/);
  assert.equal(releaseLabel({ releaseYear: "2015" }, null), "2015");
  assert.equal(releaseLabel({ releaseYear: "Coming Soon" }, local), "Coming Soon");
});

test("Deck notes prioritize blockers and use Steam's localizer for unfamiliar results", t => {
  const note = (type, name) => ({ type, token: "#SteamDeckVerified_TestResult_" + name });
  const notes = [note(1, "NewResult"), note(3, "InterfaceTextIsNotLegible"),
    note(2, "UnsupportedAntiCheatConfiguration"), note(3, "InterfaceTextIsNotLegible"), note(4, "Passed")];
  assert.deepEqual(deckReasons(notes), ["Unsupported anti-cheat", "Small text"]);
  globalThis.LocalizationManager = { LocalizeString: token => token.endsWith("NewResult") ? "New note" : token };
  t.after(() => { delete globalThis.LocalizationManager; });
  assert.deepEqual(deckReasons(notes), ["Unsupported anti-cheat", "Small text", "New note"]);
});
