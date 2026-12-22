import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { DEFAULT_SETTINGS } from "../src/types.ts";
import { tintFromPixels } from "../src/utils/artworkTint.ts";
import { detailsLayout } from "../src/utils/detailsLayout.ts";

// Load the actual card and its children without Steam or a browser.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && context.parentURL?.endsWith(".tsx")) {
      for (const extension of [".ts", ".tsx"]) {
        const file = new URL(specifier + extension, context.parentURL);
        if (existsSync(file)) return next(file.href, context);
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith(".tsx")) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.React },
    });
    return { shortCircuit: true, format: "module", source: outputText };
  },
});
const { PreviewCard } = await import("../src/components/PreviewCard.tsx");
hooks.deregister();

test("the player stays outside the details panel even when a short card cannot fit its details", () => {
  const props = {
    target: { appId: 42 }, storeAppId: 42, viewport: { width: 1280, height: 540 },
    preview: {
      status: "ok", title: "Game", publishers: ["Studio"], shortDescription: "Summary",
      recentReviewPercent: 94, deckCategory: 2, categories: [1],
      deckNotes: ["InterfaceTextIsNotLegible", "ControllerGlyphsDoNotMatchDeckDevice"]
        .map(name => ({ type: 2, token: "#SteamDeckVerified_TestResult_" + name })),
    },
  };
  for (const showDescription of [true, false]) {
    const settings = { ...DEFAULT_SETTINGS, autoWidthPercent: 45, autoWidthMax: 512, showDescription,
      showRecentReviews: true };
    const html = renderToStaticMarkup(React.createElement(PreviewCard, { ...props, settings }));
    const [player, body] = html.split('class="dlp-details dlp-details-pinned"');
    assert.match(player, /class="dlp-media" style="width:512px;height:288px"/);
    assert.ok(body);
    for (const name of ["title", "recent"]) {
      assert.ok(body.includes("dlp-" + name), name);
    }
    assert.equal(body.includes("Summary"), showDescription);
  }
});

test("details run from title to compatibility, ratings, description and playtime", () => {
  const props = {
    target: { appId: 42 }, storeAppId: 42, viewport: { width: 1280, height: 800 },
    preview: {
      status: "ok", title: "Game", developers: ["Dev"], publishers: ["Pub"], releaseDate: "1 Jan 2024",
      reviewScoreDesc: "Very Positive", reviewPercent: 92, totalReviews: 18402, metacriticScore: 86,
      recentReviewPercent: 95, recentReviewTotal: 1204, deckCategory: 2, protondbTier: "gold",
      categories: [9, 23], shortDescription: "Summary", genres: ["Action", "Indie"],
      deckNotes: [{ type: 2, token: "#SteamDeckVerified_TestResult_InterfaceTextIsNotLegible" }],
    },
    localOverview: { minutesPlayedForever: 90, isInstalled: true, sizeOnDiskBytes: 2 ** 30 },
    hltb: { status: "ok", mainHours: 12, mainExtraHours: 19, completionistHours: 34 },
  };
  const render = settings => renderToStaticMarkup(React.createElement(PreviewCard, {
    ...props, settings: { ...DEFAULT_SETTINGS, showRecentReviews: true, showFeatures: true, ...settings },
  }));
  const inOrder = (html, texts) => {
    const at = texts.map(text => html.indexOf(text));
    assert.ok(at.every((index, i) => index >= 0 && (i === 0 || index > at[i - 1])), texts + ": " + at);
  };

  const html = render({ showGenres: true, hltbDisplay: "all" });
  const [player, body] = html.split('class="dlp-details dlp-details-pinned"');
  assert.doesNotMatch(player, /ProtonDB|Playable/);
  inOrder(body, ["dlp-title", "Action", "Deck Playable", "ProtonDB Gold", "92%", "Very Positive", "Last 30 days",
    "95%", "Metacritic 86 out of 100", "Summary", "12h", "Main story", "19h", "Main + extras", "34h", "Completionist"]);
  // Only the description sits in the part that scrolls on its own.
  const scroller = body.slice(body.indexOf("dlp-description-viewport"), body.indexOf('class="dlp-footer"'));
  assert.match(scroller, /Summary/);
  assert.doesNotMatch(scroller, /92%|12h|Playable/);
  // Kept short: no credits line, review counts, Deck notes, features, playtime or achievements. Game
  // features stay hidden even where an older install saved them as on.
  for (const text of ["Dev<", "Pub", "2024", "18.4K", "1.2K", "Small text", "played", "dlp-achievements", "Co-op", "Cloud"]) {
    assert.ok(!body.includes(text), text);
  }

  const hidden = render({
    showCompatibilityBadges: false, showMetacritic: false, showRecentReviews: false,
    hltbDisplay: "off",
  });
  assert.match(hidden, /92%/);
  assert.doesNotMatch(hidden, /Metacritic|Last 30 days|ProtonDB|Deck Playable|Action|HowLongToBeat/);

  // New installs start lean: one playtime and Metacritic, without genres or recent reviews.
  const lean = renderToStaticMarkup(React.createElement(PreviewCard, { ...props, settings: DEFAULT_SETTINGS }));
  assert.match(lean, /Metacritic 86/);
  assert.match(lean, /12h/);
  assert.doesNotMatch(lean, /Last 30 days|19h|Action/);
});

test("missing scores and non-Steam shortcuts leave no empty sections", () => {
  const render = props => renderToStaticMarkup(React.createElement(PreviewCard, {
    target: { appId: 42 }, storeAppId: 42, viewport: { width: 1280, height: 800 },
    settings: { ...DEFAULT_SETTINGS, showRecentReviews: true }, ...props,
  }));
  const unrated = { status: "ok", title: "Game", shortDescription: "Summary", metacriticScore: null };
  assert.doesNotMatch(render({ preview: unrated }), /dlp-scores|dlp-compat|dlp-times|%/);
  assert.match(render({ preview: { ...unrated, reviewsReady: true } }), /No Steam reviews/);
  // A rating Steam gives without a percentage still shows.
  const worded = render({ preview: { ...unrated, reviewScoreDesc: "Mixed" } });
  assert.match(worded, /dlp-review-mixed">Mixed/);
  assert.doesNotMatch(worded, /dlp-review-score/);
  assert.match(render({ preview: { ...unrated, recentReviewPercent: 81 } }), /Steam reviews.*Last 30 days.*81%/);

  const shortcut = render({
    storeAppId: null, preview: { status: "non_steam", title: null, shortDescription: "" },
    localOverview: { isNonSteam: true, displayName: "Moonlight", reviewScoreDesc: null, artworkCandidates: [] },
  });
  assert.match(shortcut, /Moonlight/);
  assert.equal(shortcut.match(/Non-Steam shortcut/g)?.length, 1);
  assert.doesNotMatch(shortcut, /dlp-scores|dlp-times|dlp-header-ruled|dlp-description"/);
});

test("the description scrolls alone only while enough of it stays readable", () => {
  const layout = heights => detailsLayout({ minDescription: 84, ...heights });
  assert.deepEqual(layout({ available: 488, fixed: 213, description: 141 }), { pinned: true, overflow: 0 });
  assert.deepEqual(layout({ available: 400, fixed: 213, description: 250 }), { pinned: true, overflow: 63 });
  // A tall trailer or short display: everything scrolls together so nothing is cut off.
  assert.deepEqual(layout({ available: 156, fixed: 165, description: 125 }), { pinned: false, overflow: 134 });
  assert.deepEqual(layout({ available: 150, fixed: 170, description: 0 }), { pinned: false, overflow: 20 });
  // A one-line description needs only its own height.
  assert.deepEqual(layout({ available: 250, fixed: 213, description: 30 }), { pinned: true, overflow: 0 });
  assert.equal(layout({ available: 300, fixed: 213, description: 90.4 }).overflow, 0);
  assert.deepEqual(layout({ available: 0, fixed: 213, description: 90 }), { pinned: true, overflow: 0 });
});

test("the artwork tint follows the main hue and stays dark enough for light text", () => {
  const pixels = (...groups) => groups.flatMap(([count, ...rgba]) => Array(count).fill(rgba).flat());
  const tint = (...groups) => tintFromPixels(pixels(...groups))?.match(/\d+/g).map(Number);
  const [r, g, b] = tint([70, 200, 60, 30, 255], [30, 40, 90, 200, 255]);
  assert.ok(r > g && r > b, [r, g, b].join());
  const blue = tint([80, 40, 80, 220, 255], [20, 220, 60, 30, 255]);
  assert.ok(blue[2] > blue[0] && blue[2] > blue[1], blue.join());
  // Bright artwork of any hue leaves white text with at least 7:1 contrast.
  for (const rgb of [[255, 255, 255], [255, 255, 0], [0, 255, 0], [0, 255, 255], [255, 0, 0], [255, 0, 255]]) {
    const [lr, lg, lb] = tint([100, ...rgb, 255]).map(value => (value / 255) ** 2.2);
    assert.ok(1.05 / (0.2126 * lr + 0.7152 * lg + 0.0722 * lb + 0.05) >= 7, rgb.join());
  }
  // One small colourful detail doesn't colour a grey cover.
  const grey = tint([99, 120, 120, 120, 255], [1, 255, 0, 0, 255]);
  assert.ok(Math.max(...grey) - Math.min(...grey) < 20, grey.join());
  assert.equal(tintFromPixels(pixels([10, 255, 0, 0, 0])), null);
});

test("the footer and in-card controls use clickable buttons and keyboard-shaped keycaps", () => {
  const props = {
    target: { appId: 42 }, storeAppId: 42, viewport: { width: 1280, height: 800 },
    preview: { status: "ok", title: "Game", trailer: { mp4Url: "a" }, screenshots: ["one"] },
    settings: DEFAULT_SETTINGS, keyboardActive: true,
  };
  for (const footerHintsSlot of [null, { left: 100, top: 750, width: 620, height: 50 }]) {
    const card = extra => renderToStaticMarkup(React.createElement(PreviewCard, { ...props, footerHintsSlot, ...extra }));
    const html = card({});
    for (const [action, key] of [["mute", "F5"], ["cycle", "F11"], ["close", "F10"]]) {
      assert.match(html, new RegExp('<button[^>]+data-dlp-action="' + action + '"[^>]*><kbd[^>]*>' + key + '</kbd>'));
    }
    assert.doesNotMatch(card({ keyboardActive: false }), /<kbd/);
    assert.doesNotMatch(card({ menuOpen: true }), /data-dlp-action/);
    assert.doesNotMatch(card({ offline: true }), /data-dlp-action="(mute|cycle)"/);
  }
});

test("narrow cards, tight footers, failed trailers, status notices, and shortcuts render cleanly", () => {
  const baseProps = {
    target: { appId: 42 },
    storeAppId: 42,
    viewport: { width: 1280, height: 800 },
    preview: {
      status: "ok",
      title: "Northwind",
      shortDescription: "Summary text",
      reviewScoreDesc: "Mixed",
      reviewPercent: 48,
      totalReviews: 12400,
      metacriticScore: 72,
      trailer: { mp4Url: "a" },
      screenshots: ["s1", "s2"],
    },
    hltb: { status: "ok", mainHours: 12, mainExtraHours: 24, completionistHours: 48 },
    settings: { ...DEFAULT_SETTINGS, autoWidth: false, splitWidth: 280, hltbDisplay: "all" },
  };

  // Tight 164px footer slot falls back to in-card hints outside .dlp-details; narrow HLTB uses 100%;
  // review count replaces generic label when recent reviews are off; Mixed uses neutral circle icon.
  const narrowHtml = renderToStaticMarkup(React.createElement(PreviewCard, {
    ...baseProps,
    footerHintsSlot: { left: 200, top: 752, width: 164, height: 48 },
  }));
  assert.doesNotMatch(narrowHtml, /dlp-footer-bar-hints/);
  assert.match(narrowHtml, /dlp-hints-bar/);
  assert.match(narrowHtml, /12\.4k Steam reviews/);
  assert.match(narrowHtml, />100%</);
  assert.match(narrowHtml, /<circle cx="12" cy="12" r="9\.5"/);

  // Failed trailer releases the Mute hint even while screenshots remain available.
  const failedHtml = renderToStaticMarkup(React.createElement(PreviewCard, {
    ...baseProps,
    trailerFailed: true,
    footerHintsSlot: null,
  }));
  assert.doesNotMatch(failedHtml, /data-dlp-action="mute"/);
  assert.match(failedHtml, /data-dlp-action="close"/);

  // Plain-English store status notices remain visible even when Show Description is off.
  for (const [preview, expected, offline] of [
    [{ status: "error", title: "Game", shortDescription: "" }, "Couldn’t load store details. Try again later.", false],
    [{ status: "not_found", title: "Game", shortDescription: "" }, "No Steam Store page found for this game.", false],
    [{ status: "rate_limited", title: "Game", shortDescription: "" }, "Steam is limiting requests. Try again later.", false],
    [{ status: "not_found", title: "Game", shortDescription: "" }, "Connect once to save this game’s details.", true],
  ]) {
    const statusHtml = renderToStaticMarkup(React.createElement(PreviewCard, {
      target: { appId: 42 },
      storeAppId: 42,
      viewport: { width: 1280, height: 800 },
      preview,
      offline,
      settings: { ...DEFAULT_SETTINGS, showDescription: false },
    }));
    assert.ok(statusHtml.includes(expected), expected);
    assert.doesNotMatch(statusHtml, /Steam Store API/);
  }

  // Unmatched shortcut with no artwork collapses .dlp-media instead of repeating the title.
  const shortcutHtml = renderToStaticMarkup(React.createElement(PreviewCard, {
    target: { appId: 3012345678 },
    storeAppId: null,
    viewport: { width: 1280, height: 800 },
    preview: { status: "non_steam", title: null, shortDescription: "" },
    localOverview: { isNonSteam: true, displayName: "Moonlight", artworkCandidates: [] },
    settings: DEFAULT_SETTINGS,
  }));
  assert.doesNotMatch(shortcutHtml, /dlp-media/);
  assert.equal(shortcutHtml.match(/Moonlight/g)?.length, 1);

  // Heroic match with a different Steam title surfaces a quiet Steam match cue while keeping library title.
  const heroicHtml = renderToStaticMarkup(React.createElement(PreviewCard, {
    target: { appId: 3012345678 },
    storeAppId: 42,
    viewport: { width: 1280, height: 800 },
    preview: { status: "ok", title: "Control Ultimate Edition", shortDescription: "Summary" },
    localOverview: { isNonSteam: true, displayName: "Control (Epic)", artworkCandidates: [] },
    settings: DEFAULT_SETTINGS,
  }));
  assert.match(heroicHtml, /<h3 class="dlp-title">Control \(Epic\)<\/h3>/);
  assert.match(heroicHtml, /Steam match · Control Ultimate Edition/);

  // Loading state reserves compatibility & score rows so async arrival avoids layout shifts.
  const loadingHtml = renderToStaticMarkup(React.createElement(PreviewCard, {
    target: { appId: 42 },
    storeAppId: 42,
    viewport: { width: 1280, height: 800 },
    preview: { status: "loading", title: "Northwind", shortDescription: "" },
    settings: DEFAULT_SETTINGS,
  }));
  assert.match(loadingHtml, /dlp-compat-loading/);
  assert.match(loadingHtml, /dlp-scores-loading/);
});
