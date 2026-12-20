import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { DEFAULT_SETTINGS } from "../src/types.ts";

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

test("the player stays outside one scrolling body even when a short card cannot fit its rows", () => {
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
    const [player, body] = html.split('class="dlp-details-viewport"');
    assert.match(player, /class="dlp-media" style="width:512px;height:288px"/);
    assert.ok(body);
    for (const name of ["title", "recent"]) {
      assert.ok(body.includes("dlp-" + name), name);
    }
    assert.equal(body.includes("Summary"), showDescription);
  }
});

test("details are grouped into labelled rows and the compatibility badges sit in the Deck row", () => {
  const props = {
    target: { appId: 42 }, storeAppId: 42, viewport: { width: 1280, height: 800 },
    preview: {
      status: "ok", title: "Game", developers: ["Dev"], publishers: ["Pub"], releaseDate: "1 Jan 2024",
      reviewScoreDesc: "Very Positive", reviewPercent: 92, totalReviews: 18402, metacriticScore: 86,
      recentReviewPercent: 95, recentReviewTotal: 1204, deckCategory: 2, protondbTier: "gold",
      categories: [9, 23], shortDescription: "Summary",
      deckNotes: [{ type: 2, token: "#SteamDeckVerified_TestResult_InterfaceTextIsNotLegible" }],
    },
    localOverview: { minutesPlayedForever: 90, isInstalled: true, sizeOnDiskBytes: 2 ** 30 },
    hltb: { status: "ok", mainHours: 12, mainExtraHours: 19, completionistHours: 34 },
  };
  const render = settings => renderToStaticMarkup(React.createElement(PreviewCard, {
    ...props, settings: { ...DEFAULT_SETTINGS, showRecentReviews: true, showFeatures: true, ...settings },
  }));
  const labels = html => [...html.matchAll(/<dt class="dlp-fact-label">([^<]+)<\/dt>/g)].map(match => match[1]);

  const html = render({});
  const [player, body] = html.split('class="dlp-details-viewport"');
  assert.doesNotMatch(player, /ProtonDB|Playable/);
  // Game features stay hidden even where an older install saved them as on.
  assert.deepEqual(labels(body), ["Reviews", "Deck", "To beat"]);
  assert.doesNotMatch(body, /Co-op|Cloud/);
  const deck = body.slice(body.indexOf("dlp-fact-deck"), body.indexOf("dlp-fact-hltb"));
  for (const text of ["Playable", "ProtonDB Gold"]) assert.ok(deck.includes(text), text);
  const reviews = body.slice(body.indexOf("dlp-fact-reviews"), body.indexOf("dlp-fact-deck"));
  // All time, then the last 30 days, then Metacritic, each on its own line.
  const order = ["All time", "Very Positive", "92%", "Last 30 days", "95%", "MC 86"].map(text => reviews.indexOf(text));
  assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), String(order));
  assert.equal(reviews.match(/class="dlp-fact-line/g)?.length, 3);
  // Kept short: no credits line, review counts, Deck notes, playtime or achievements.
  for (const text of ["Dev", "Pub", "2024", "18.4K", "1.2K", "Small text", "played", "dlp-achievements"]) {
    assert.ok(!body.includes(text), text);
  }
  // The description follows the rows.
  assert.ok(body.indexOf("Summary") > body.indexOf("dlp-fact-hltb"));

  const hidden = render({
    showCompatibilityBadges: false, showMetacritic: false, showRecentReviews: false,
    hltbDisplay: "off",
  });
  assert.deepEqual(labels(hidden), ["Reviews"]);
  assert.doesNotMatch(hidden, /MC 86|Last 30 days|ProtonDB/);

  // New installs start lean: Metacritic stays and recent reviews are off.
  const lean = renderToStaticMarkup(React.createElement(PreviewCard, { ...props, settings: DEFAULT_SETTINGS }));
  assert.deepEqual(labels(lean), ["Reviews", "Deck", "To beat"]);
  assert.match(lean, /MC 86/);
  assert.doesNotMatch(lean, /Last 30 days/);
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
