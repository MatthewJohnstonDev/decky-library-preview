import test from "node:test";
import assert from "node:assert/strict";

import {
  computePreviewPosition,
  isDockedPosition,
  isSplitPosition,
  isStickyPanelPosition,
  resolveDockSide,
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
  computePreloadDelayMs,
  computeVideoPrebufferDelayMs,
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

test("computePreviewPosition centers card within safe Steam Deck viewport", () => {
  const pos = computePreviewPosition(
    { left: 500, top: 300, width: 180, height: 270, right: 680, bottom: 570 },
    { width: 1280, height: 800 },
    { cardWidth: 380 }
  );

  assert.equal(pos.width, 380);
  assert.equal(pos.maxHeight, 800 - 96);
  assert.equal(pos.originX, "center");
  assert.equal(pos.left, 400);
  assert.ok(pos.top >= 48);
  assert.ok(pos.top + 521 <= 800 - 48);
});

test("computePreviewPosition clamps cards near top-left and bottom-right edges", () => {
  const topLeft = computePreviewPosition(
    { left: 8, top: 10, width: 160, height: 240, right: 168, bottom: 250 },
    { width: 1280, height: 800 },
    { cardWidth: 380 }
  );
  assert.equal(topLeft.left, 16);
  assert.equal(topLeft.top, 48);
  assert.equal(topLeft.originX, "left");
  assert.equal(topLeft.originY, "top");

  const bottomRight = computePreviewPosition(
    { left: 1120, top: 560, width: 160, height: 240, right: 1280, bottom: 800 },
    { width: 1280, height: 800 },
    { cardWidth: 380 }
  );
  assert.equal(bottomRight.left, 1280 - 16 - 380);
  assert.equal(bottomRight.top, 800 - 48 - 521);
  assert.equal(bottomRight.originX, "right");
  assert.equal(bottomRight.originY, "bottom");

  // Explicit measured height prevents bottom cut-off on Steam Deck 1280x800
  const measuredBottom = computePreviewPosition(
    { left: 1120, top: 560, width: 160, height: 240, right: 1280, bottom: 800 },
    { width: 1280, height: 800 },
    { cardWidth: 380, estimatedHeight: 560 }
  );
  assert.ok(measuredBottom.top + 560 <= 800 - 48);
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
  assert.equal(formatHltbDisplay(sampleHltb, "main"), "Main 60h");
  assert.equal(formatHltbDisplay(sampleHltb, "main_extra"), "Main+ 101h");
  assert.equal(formatHltbDisplay(sampleHltb, "completionist"), "100% 134.5h");
  assert.equal(
    formatHltbDisplay(sampleHltb, "all"),
    "Main 60h · Main+ 101h · 100% 134.5h"
  );
});

test("computePreloadDelayMs avoids eager preload on tiny delays and warms before hover completes", () => {
  assert.equal(computePreloadDelayMs(300), null);
  assert.equal(computePreloadDelayMs(450), null);
  assert.equal(computePreloadDelayMs(1000), 350);
  assert.equal(computePreloadDelayMs(1500), 450);
  assert.equal(computePreloadDelayMs(3000), 450);
});

test("computePreviewPosition supports center, corners, bottom_center, custom height, and wide width", () => {
  const anchor = { left: 40, top: 100, width: 160, height: 240, right: 200, bottom: 340 };
  const viewport = { width: 1280, height: 800 };

  const centered = computePreviewPosition(anchor, viewport, {
    cardWidth: 640,
    cardHeight: 500,
    position: "center",
  });
  assert.equal(centered.width, 640);
  assert.equal(centered.height, 500);
  assert.equal(centered.left, 320);
  assert.equal(centered.top, 48 + (704 - 500) / 2);
  assert.equal(centered.originX, "center");
  assert.equal(centered.originY, "center");

  const topRight = computePreviewPosition(anchor, viewport, {
    cardWidth: 400,
    cardHeight: 360,
    position: "top_right",
  });
  assert.equal(topRight.left, 1280 - 16 - 400);
  assert.equal(topRight.top, 48);
  assert.equal(topRight.originX, "right");
  assert.equal(topRight.originY, "top");

  const bottomRight = computePreviewPosition(anchor, viewport, {
    cardWidth: 400,
    cardHeight: 360,
    position: "bottom_right",
  });
  assert.equal(bottomRight.left, 1280 - 16 - 400);
  assert.equal(bottomRight.top, 800 - 48 - 360);
  assert.equal(bottomRight.originX, "right");
  assert.equal(bottomRight.originY, "bottom");

  const bottomCenter = computePreviewPosition(anchor, viewport, {
    cardWidth: 500,
    cardHeight: 300,
    position: "bottom_center",
  });
  assert.equal(bottomCenter.left, (1280 - 500) / 2);
  assert.equal(bottomCenter.top, 800 - 48 - 300);
  assert.equal(bottomCenter.originX, "center");
  assert.equal(bottomCenter.originY, "bottom");

  // Clamps excessively wide/tall requests safely inside viewport margins
  const clamped = computePreviewPosition(anchor, viewport, {
    cardWidth: 1600,
    cardHeight: 1200,
    position: "center",
  });
  assert.equal(clamped.width, 1280 - 32);
  assert.equal(clamped.height, 800 - 96);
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

test("computeVideoPrebufferDelayMs stages trailer silently before hover delay expires", () => {
  assert.equal(computeVideoPrebufferDelayMs(1500, false), null);
  assert.equal(computeVideoPrebufferDelayMs(400, true), null);
  assert.equal(computeVideoPrebufferDelayMs(700, true), 350);
  assert.equal(computeVideoPrebufferDelayMs(1500, true), 900);
  assert.equal(computeVideoPrebufferDelayMs(900, true), 450);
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

test("Docked bar positioning auto-flips top/bottom with hysteresis and supports beside_card", () => {
  const viewport = { width: 1280, height: 800 };

  assert.equal(isSplitPosition("split_right"), true);
  assert.equal(isSplitPosition("dock_auto"), false);
  assert.equal(isStickyPanelPosition("split_right"), true);
  assert.equal(isStickyPanelPosition("dock_auto"), true);
  assert.equal(isStickyPanelPosition("over_card"), false);

  // Split-screen right inspector docks flush on the right edge with slimmer 380px default
  const splitPos = computePreviewPosition(
    { left: 100, top: 120, width: 180, height: 260, right: 280, bottom: 380 },
    viewport,
    { cardWidth: 380, position: "split_right" }
  );
  assert.equal(splitPos.layoutMode, "split");
  assert.equal(splitPos.width, 380);
  assert.equal(splitPos.height, 800 - 96);
  assert.equal(splitPos.left, 1280 - 380);
  assert.equal(splitPos.top, 48);
  assert.equal(splitPos.originX, "right");

  // Allows slim splitWidth down to 280px
  const slimSplit = computePreviewPosition(
    { left: 100, top: 120, width: 180, height: 260, right: 280, bottom: 380 },
    viewport,
    { cardWidth: 380, splitWidth: 200, position: "split_right" }
  );
  assert.equal(slimSplit.width, 280);
  assert.equal(slimSplit.left, 1280 - 280);

  // Clamps excessively wide splitWidth to 50% of viewport
  const clampedSplit = computePreviewPosition(
    { left: 100, top: 120, width: 180, height: 260, right: 280, bottom: 380 },
    viewport,
    { cardWidth: 380, splitWidth: 900, position: "split_right" }
  );
  assert.equal(clampedSplit.width, 640);
  assert.equal(clampedSplit.left, 640);

  assert.equal(isDockedPosition("dock_auto"), true);
  assert.equal(isDockedPosition("dock_bottom"), true);
  assert.equal(isDockedPosition("dock_top"), true);
  assert.equal(isDockedPosition("beside_card"), false);
  assert.equal(isDockedPosition("over_card"), false);

  // Upper-row card docks cleanly at the bottom
  const upperCard = { left: 100, top: 90, width: 180, height: 260, right: 280, bottom: 350 };
  const dockedBottom = computePreviewPosition(upperCard, viewport, {
    cardWidth: 380,
    dockWidth: 840,
    position: "dock_auto",
  });
  assert.equal(dockedBottom.layoutMode, "docked");
  assert.equal(dockedBottom.dockSide, "bottom");
  assert.equal(dockedBottom.width, 840);
  assert.equal(dockedBottom.left, (1280 - 840) / 2);
  assert.ok(dockedBottom.top > upperCard.bottom);

  // Lower-row card flips dock cleanly to the top so it never covers the card
  const lowerCard = { left: 100, top: 470, width: 180, height: 260, right: 280, bottom: 730 };
  const dockedTop = computePreviewPosition(lowerCard, viewport, {
    cardWidth: 380,
    dockWidth: 840,
    position: "dock_auto",
    previousDockSide: "bottom",
  });
  assert.equal(dockedTop.layoutMode, "docked");
  assert.equal(dockedTop.dockSide, "top");
  assert.equal(dockedTop.top, 54);

  // Hysteresis keeps the previous side when card is safely in the middle band
  // AND never oscillates even when a tall 270px card overlaps both top and bottom dock zones
  const middleCard = { left: 100, top: 265, width: 180, height: 270, right: 280, bottom: 535 };
  let side = null;
  const seenSides = [];
  for (let i = 0; i < 10; i += 1) {
    const pos = computePreviewPosition(middleCard, viewport, {
      cardWidth: 380,
      dockWidth: 840,
      position: "dock_auto",
      previousDockSide: side,
    });
    side = pos.dockSide;
    seenSides.push(side);
  }
  assert.equal(new Set(seenSides).size, 1);
  assert.equal(
    resolveDockSide(middleCard, viewport, 212, "dock_auto", "bottom"),
    "bottom"
  );
  assert.equal(
    resolveDockSide(middleCard, viewport, 212, "dock_auto", "top"),
    "top"
  );

  // Beside-card places card to the right when space permits, or left near the right edge
  const besideRight = computePreviewPosition(upperCard, viewport, {
    cardWidth: 380,
    position: "beside_card",
  });
  assert.equal(besideRight.layoutMode, "floating");
  assert.equal(besideRight.originX, "left");
  assert.equal(besideRight.left, upperCard.right + 14);

  const farRightCard = { left: 1040, top: 120, width: 180, height: 260, right: 1220, bottom: 380 };
  const besideLeft = computePreviewPosition(farRightCard, viewport, {
    cardWidth: 380,
    position: "beside_card",
  });
  assert.equal(besideLeft.originX, "right");
  assert.equal(besideLeft.left, farRightCard.left - 14 - 380);
});

test("Library status and generic shortcut helpers format cleanly", () => {
  assert.equal(getShortcutButtonCode("r3"), 16);
  assert.equal(getShortcutLabel("r3"), "R3");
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
