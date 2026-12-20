import React from "react";
import type {
  CardTarget,
  GamePreviewData,
  HltbData,
  LocalAppOverview,
  PluginSettings,
  ViewportSize,
} from "../types";
import { mediaState } from "../utils/media";
import { computeSplitInspectorPosition, inspectorScale } from "../utils/positioning";
import {
  formatHltbDisplay,
  getDeckBadgeInfo,
  getProtonDbBadgeInfo,
  getReviewSentiment,
  getShortcutLabel,
  MEDIA_KEY,
  MUTE_KEY,
  PREVIEW_KEY,
} from "../utils/reviewHelpers";
import type { FooterHintsSlot } from "../utils/splitHost";
import { AutoScrollDetails } from "./AutoScrollDetails";
import { ShortcutButton } from "./ShortcutButton";
import { TrailerPlayer } from "./TrailerPlayer";

interface PreviewCardProps {
  target: CardTarget;
  keyboardActive: boolean;
  storeAppId: number | null;
  viewport: ViewportSize;
  preview: GamePreviewData | null;
  localOverview: LocalAppOverview | null;
  hltb: HltbData | null;
  trailerMutedOverride?: boolean | null;
  mediaCycleIndex?: number;
  deferTrailer?: boolean;
  offline?: boolean;
  cachedHeader?: string | null;
  chromeHeaderHeight?: number;
  chromeFooterHeight?: number;
  footerHintsSlot?: FooterHintsSlot | null;
  menuOpen?: boolean;
  settings: PluginSettings;
}

export const PreviewCard: React.FC<PreviewCardProps> = ({
  target,
  keyboardActive,
  storeAppId,
  viewport,
  preview,
  localOverview,
  hltb,
  trailerMutedOverride,
  mediaCycleIndex = 0,
  deferTrailer = false,
  offline = false,
  cachedHeader,
  chromeHeaderHeight,
  chromeFooterHeight,
  footerHintsSlot,
  menuOpen = false,
  settings,
}) => {
  const pos = computeSplitInspectorPosition(viewport, {
    splitWidth: settings.splitWidth,
    autoWidth: settings.autoWidth,
    autoWidthPercent: settings.autoWidthPercent,
    autoWidthMax: settings.autoWidthMax,
    topSafeMargin: chromeHeaderHeight,
    bottomSafeMargin: chromeFooterHeight,
  });

  const scale = inspectorScale(pos.width, pos.height);
  const density = pos.height < 540 ? " dlp-compact" : pos.height < pos.width * 1.4 ? " dlp-wide" : "";

  const isLoading = preview === null || preview.status === "loading";
  const isNonSteam = storeAppId === null;

  const media = mediaState(preview, settings, mediaCycleIndex, deferTrailer, offline);
  const localOnly = offline || preview?.offline;
  // Keep the name used in the library when a matched shortcut shows another store page's details.
  const title =
    (localOverview?.isNonSteam && localOverview.displayName) ||
    preview?.title || localOverview?.displayName || `Steam App ${target.appId}`;

  const posterSet = new Set<string>();
  const addPoster = (url: string | null | undefined) => {
    if (typeof url === "string" && url.length > 0) {
      posterSet.add(url);
    }
  };

  if (isNonSteam) {
    for (const url of localOverview?.artworkCandidates ?? []) {
      addPoster(url);
    }
    addPoster(target.cardImageUrl);
  } else {
    addPoster(cachedHeader);
    if (!localOnly && cachedHeader === null) {
      addPoster(preview?.headerImage);
      addPoster(preview?.trailer?.thumbnail);
    }
    for (const url of localOverview?.artworkCandidates ?? []) {
      addPoster(url);
    }
    if (!localOnly && cachedHeader === null) {
      addPoster(`https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${storeAppId}/header.jpg`);
    }
    addPoster(target.cardImageUrl);
  }

  const posterCandidates = Array.from(posterSet);

  const effectiveReviewDesc =
    preview?.reviewScoreDesc || localOverview?.reviewScoreDesc || null;
  const effectiveReviewPercent =
    preview?.reviewPercent ?? localOverview?.reviewPercent ?? null;

  const sentiment = getReviewSentiment(
    effectiveReviewPercent,
    effectiveReviewDesc
  );
  const hltbLabel = formatHltbDisplay(hltb, settings.hltbDisplay);
  const effectiveDeckCategory =
    preview?.deckCategory || localOverview?.deckCategory || 0;
  const deckBadge = settings.showCompatibilityBadges
    ? getDeckBadgeInfo(effectiveDeckCategory)
    : null;
  const protonBadge =
    settings.showCompatibilityBadges && !isNonSteam
      ? getProtonDbBadgeInfo(preview?.protondbTier)
      : null;
  const effectiveMuted = trailerMutedOverride ?? settings.muteTrailer;
  const toggleShortcutLabel = getShortcutLabel(settings.toggleShortcut, keyboardActive ? PREVIEW_KEY : undefined);
  const muteShortcutLabel = getShortcutLabel(media.mute, keyboardActive ? MUTE_KEY : undefined);
  const mediaCycleShortcutLabel = getShortcutLabel(media.cycle, keyboardActive ? MEDIA_KEY : undefined);

  let metacriticClass = "dlp-metacritic";
  if (
    preview?.metacriticScore !== null &&
    preview?.metacriticScore !== undefined
  ) {
    if (preview.metacriticScore < 50) {
      metacriticClass += " dlp-metacritic-low";
    } else if (preview.metacriticScore < 75) {
      metacriticClass += " dlp-metacritic-mid";
    }
  }

  let fallbackNotice = "";
  if (!isLoading && !preview?.shortDescription) {
    if (isNonSteam) {
      fallbackNotice = "Non-Steam shortcut in your library.";
    } else if (localOnly && preview?.status !== "ok") {
      fallbackNotice = "Store details haven’t been saved for this game yet.";
    } else if (preview?.status === "rate_limited") {
      fallbackNotice =
        "Steam Store API temporarily rate-limited. Try again in a moment.";
    } else if (
      preview?.status === "error" ||
      preview?.status === "not_found"
    ) {
      fallbackNotice =
        "Store details unavailable offline or app is not listed on the Steam Store.";
    }
  }

  const recent = settings.showRecentReviews && !isNonSteam ? preview?.recentReviewPercent : null;
  const metacritic = settings.showMetacritic ? preview?.metacriticScore ?? null : null;

  const renderHintsInFooterBar = Boolean(
    settings.showControlHints && footerHintsSlot
  );
  const descriptionText = preview?.shortDescription || fallbackNotice;
  const showInCardHints = Boolean(
    settings.showControlHints && !renderHintsInFooterBar && !menuOpen
  );

  // One labelled row per kind of information, so related facts stay together.
  const facts: { key: string; label: string; value: React.ReactNode }[] = [];

  const reviewLine = effectiveReviewDesc && !isNonSteam ? (
    <>
      <span className="dlp-review-period">All time</span>
      <span className={`dlp-review-text dlp-review-${sentiment}`}>
        <span>{effectiveReviewDesc}</span>
        {effectiveReviewPercent !== null && <span>{effectiveReviewPercent}%</span>}
      </span>
    </>
  ) : preview?.reviewsReady && !isNonSteam ? (
    <span className="dlp-review-text dlp-review-neutral">No Steam reviews</span>
  ) : null;
  if (reviewLine || metacritic !== null || recent != null) {
    facts.push({
      key: "reviews",
      label: "Reviews",
      value: (
        <>
          {reviewLine && <div className="dlp-fact-line">{reviewLine}</div>}
          {recent != null && (
            <div className="dlp-fact-line dlp-recent">
              <span className="dlp-review-period">Last 30 days</span>
              <strong className={`dlp-review-${getReviewSentiment(recent, null)}`}>{recent}%</strong>
            </div>
          )}
          {metacritic !== null && (
            <div className="dlp-fact-line">
              <span className={metacriticClass} title="Metacritic">MC {metacritic}</span>
            </div>
          )}
        </>
      ),
    });
  } else if (isLoading && !isNonSteam) {
    facts.push({ key: "reviews", label: "Reviews", value: <div className="dlp-shimmer" style={{ width: "70%" }} /> });
  }

  if (deckBadge || protonBadge) {
    facts.push({
      key: "deck",
      label: "Deck",
      value: (
        <div className="dlp-fact-line">
          {deckBadge && (
            <span className={`dlp-chip dlp-deck-${deckBadge.tone}`} title={deckBadge.label}>
              {deckBadge.label.replace(/^Deck /, "")}
            </span>
          )}
          {protonBadge && (
            <span className={`dlp-chip dlp-proton-${protonBadge.tier}`}>{protonBadge.label}</span>
          )}
        </div>
      ),
    });
  }

  if (hltbLabel) {
    facts.push({
      key: "hltb",
      label: "To beat",
      value: <span className="dlp-hltb-text" title="HowLongToBeat">{hltbLabel}</span>,
    });
  }

  const controls = (variant: "footer" | "card") => (
    <>
      {muteShortcutLabel && (
        <ShortcutButton action="mute" shortcut={muteShortcutLabel} variant={variant}>
          {effectiveMuted ? "Unmute" : "Mute"}
        </ShortcutButton>
      )}
      {mediaCycleShortcutLabel && (
        <ShortcutButton action="cycle" shortcut={mediaCycleShortcutLabel} variant={variant}>
          {media.action}
        </ShortcutButton>
      )}
      {toggleShortcutLabel && (
        <ShortcutButton action="close" shortcut={toggleShortcutLabel} variant={variant}>
          {variant === "footer" ? "Close Preview" : "Close"}
        </ShortcutButton>
      )}
    </>
  );

  return (
    <>
      {/* Steam's footer lists the context menu's own buttons while it is open. */}
      {renderHintsInFooterBar && footerHintsSlot && !menuOpen && (
        <div
          className={`dlp-footer-bar-hints${settings.reduceMotion ? " dlp-reduce-motion" : ""}`}
          style={{
            left: `${footerHintsSlot.left}px`,
            top: `${footerHintsSlot.top}px`,
            width: `${footerHintsSlot.width}px`,
            height: `${footerHintsSlot.height}px`,
          }}
        >
          {controls("footer")}
        </div>
      )}

      <div
        className={`dlp-card dlp-card-split${density}${settings.reduceMotion ? " dlp-reduce-motion" : ""}`}
        style={{
          left: `${pos.left}px`,
          top: `${pos.top}px`,
          width: `${pos.width}px`,
          height: `${pos.height}px`,
          "--dlp-scale": scale,
        } as React.CSSProperties}
      >
        <TrailerPlayer
          trailer={media.trailer}
          trailerLabel={media.trailerLabel}
          posterCandidates={posterCandidates}
          screenshots={media.slides}
          slideStart={media.slideStart}
          reduceMotion={settings.reduceMotion}
          fallbackTitle={title}
          muted={effectiveMuted}
          muteShortcutLabel={menuOpen ? null : muteShortcutLabel}
          volume={settings.trailerVolume}
          maxResolution={settings.maxResolution}
          inspectorWidth={pos.width}
          inspectorHeight={pos.height}
        />

        <AutoScrollDetails
          key={target.appId}
          active={settings.descriptionSpeed > 0 && !settings.reduceMotion}
          speed={settings.descriptionSpeed * scale}
          menuOpen={menuOpen}
        >
          <div className="dlp-body-top">
            <div className="dlp-header-row">
              <h3 className="dlp-title">{title}</h3>
              {(localOnly || preview?.stale) && (
                <span className="dlp-offline">{localOnly ? "Offline" : "Cached"}</span>
              )}
            </div>

            {settings.showGenres &&
              preview?.genres &&
              preview.genres.length > 0 && (
                <div className="dlp-genre-row">
                  {preview.genres.slice(0, 3).map((genre) => (
                    <span key={genre} className="dlp-genre-tag">
                      {genre}
                    </span>
                  ))}
                </div>
              )}

            {facts.length > 0 && (
              <dl className="dlp-facts">
                {facts.map((fact) => (
                  <React.Fragment key={fact.key}>
                    <dt className="dlp-fact-label">{fact.label}</dt>
                    <dd className={`dlp-fact dlp-fact-${fact.key}`}>{fact.value}</dd>
                  </React.Fragment>
                ))}
              </dl>
            )}

            {settings.showDescription &&
              (isLoading ? (
                <div className="dlp-description-loading">
                  <div className="dlp-shimmer" style={{ width: "96%" }} />
                  <div className="dlp-shimmer" style={{ width: "84%" }} />
                  <div className="dlp-shimmer" style={{ width: "72%" }} />
                </div>
              ) : descriptionText ? (
                <p className="dlp-description">{descriptionText}</p>
              ) : null)}
          </div>

          {showInCardHints && (
            <div className="dlp-hints-bar">
              <ShortcutButton action="open" shortcut={keyboardActive ? "Enter" : "A"} variant="card">
                Open
              </ShortcutButton>
              {controls("card")}
            </div>
          )}
        </AutoScrollDetails>
      </div>
    </>
  );
};
