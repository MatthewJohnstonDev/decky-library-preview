import test from "node:test";
import assert from "node:assert/strict";

import { computePreviewPosition } from "../src/utils/positioning.ts";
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
  formatDiskSize,
  formatHltbDisplay,
  formatHltbHours,
  getActionShortcutButtonCode,
  getActionShortcutLabel,
  getDeckBadgeInfo,
  getMuteShortcutButtonCode,
  getMuteShortcutLabel,
  getProtonDbBadgeInfo,
  mapSteamReviewScoreToDesc,
} from "../src/utils/reviewHelpers.ts";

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

test("getActionShortcutButtonCode and getActionShortcutLabel map controller modes", () => {
  assert.equal(getActionShortcutButtonCode("x"), 3);
  assert.equal(getActionShortcutButtonCode("y"), 4);
  assert.equal(getActionShortcutButtonCode("start"), 14);
  assert.equal(getActionShortcutButtonCode("r3"), 16);
  assert.equal(getActionShortcutButtonCode("none"), null);

  assert.equal(getActionShortcutLabel("x"), "X");
  assert.equal(getActionShortcutLabel("y"), "Y");
  assert.equal(getActionShortcutLabel("start"), "≡");
  assert.equal(getActionShortcutLabel("r3"), "R3");
  assert.equal(getActionShortcutLabel("none"), null);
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

test("formatDiskSize, badge helpers, and mute shortcut mappings work accurately", () => {
  assert.equal(formatDiskSize(0), null);
  assert.equal(formatDiskSize(500 * 1024 * 1024), "500 MB");
  assert.equal(formatDiskSize(45.3 * 1024 * 1024 * 1024), "45.3 GB");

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
