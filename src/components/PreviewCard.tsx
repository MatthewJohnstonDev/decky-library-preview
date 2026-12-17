import React from "react";
import { FaTrophy } from "react-icons/fa";
import type {
  AchievementProgress,
  CardTarget,
  GamePreviewData,
  HltbData,
  LocalAppOverview,
  PluginSettings,
  ViewportSize,
} from "../types";
import { mediaState } from "../utils/media";
import { computeSplitInspectorPosition } from "../utils/positioning";
import {
  formatHltbDisplay,
  formatLibraryStatusLabel,
  formatReviewCount,
  getDeckBadgeInfo,
  getProtonDbBadgeInfo,
  getReviewSentiment,
  getShortcutLabel,
} from "../utils/reviewHelpers";
import type { FooterHintsSlot } from "../utils/splitHost";
import { AutoScrollDescription } from "./AutoScrollDescription";
import { TrailerPlayer } from "./TrailerPlayer";

interface PreviewCardProps {
  target: CardTarget;
  storeAppId: number | null;
  viewport: ViewportSize;
  preview: GamePreviewData | null;
  localOverview: LocalAppOverview | null;
  hltb: HltbData | null;
  achievements?: AchievementProgress | null;
  trailerMutedOverride?: boolean | null;
  mediaCycleIndex?: number;
  deferTrailer?: boolean;
  offline?: boolean;
  cachedHeader?: string | null;
  chromeHeaderHeight?: number;
  chromeFooterHeight?: number;
  footerHintsSlot?: FooterHintsSlot | null;
  settings: PluginSettings;
}

export const PreviewCard: React.FC<PreviewCardProps> = ({
  target,
  storeAppId,
  viewport,
  preview,
  localOverview,
  hltb,
  achievements,
  trailerMutedOverride,
  mediaCycleIndex = 0,
  deferTrailer = false,
  offline = false,
  cachedHeader,
  chromeHeaderHeight,
  chromeFooterHeight,
  footerHintsSlot,
  settings,
}) => {
  const pos = computeSplitInspectorPosition(viewport, {
    splitWidth: settings.splitWidth,
    topSafeMargin: chromeHeaderHeight,
    bottomSafeMargin: chromeFooterHeight,
  });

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
  const reviewCountLabel = formatReviewCount(preview?.totalReviews ?? 0);
  const hltbLabel = formatHltbDisplay(hltb, settings.hltbDisplay);
  const libraryStatusLabel = settings.showLibraryStatus
    ? formatLibraryStatusLabel(localOverview, true)
    : null;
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
  const muteShortcutLabel = getShortcutLabel(media.mute);
  const toggleShortcutLabel = getShortcutLabel(settings.toggleShortcut);
  const mediaCycleShortcutLabel = getShortcutLabel(media.cycle);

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

  const statItems: React.ReactNode[] = [];

  if (isNonSteam) {
    statItems.push(
      <span key="nonsteam" className="dlp-review-text dlp-review-neutral">
        Non-Steam Game
      </span>
    );
  } else if (effectiveReviewDesc) {
    statItems.push(
      <span key="reviews" className={`dlp-review-text dlp-review-${sentiment}`}>
        <span>{effectiveReviewDesc}</span>
        {effectiveReviewPercent !== null && (
          <span>{effectiveReviewPercent}%</span>
        )}
        {reviewCountLabel && (
          <span className="dlp-review-count">({reviewCountLabel})</span>
        )}
      </span>
    );
  } else if (preview?.reviewsReady) {
    statItems.push(
      <span key="noreviews" className="dlp-review-text dlp-review-neutral">
        No Steam Reviews
      </span>
    );
  }

  if (
    settings.showMetacritic &&
    preview?.metacriticScore !== null &&
    preview?.metacriticScore !== undefined
  ) {
    statItems.push(
      <span key="mc" className={metacriticClass} title="Metacritic">
        MC {preview.metacriticScore}
      </span>
    );
  }

  const developerSubtitle =
    preview?.developers?.length || preview?.releaseYear
      ? [preview?.developers?.[0], preview?.releaseYear]
          .filter(Boolean)
          .join(" · ")
      : null;

  const renderHintsInFooterBar = Boolean(
    settings.showControlHints && footerHintsSlot
  );
  const descriptionText = preview?.shortDescription || fallbackNotice;
  const hasFooterBarHints = Boolean(muteShortcutLabel || mediaCycleShortcutLabel || toggleShortcutLabel);
  const showAchievementsRow = Boolean(
    settings.showAchievements &&
      !isNonSteam &&
      achievements &&
      achievements.total > 0
  );
  const showInCardHints = Boolean(
    settings.showControlHints && !renderHintsInFooterBar
  );

  return (
    <>
      {renderHintsInFooterBar && footerHintsSlot && hasFooterBarHints && (
        <div
          className={`dlp-footer-bar-hints${settings.reduceMotion ? " dlp-reduce-motion" : ""}`}
          aria-hidden="true"
          style={{
            left: `${footerHintsSlot.left}px`,
            top: `${footerHintsSlot.top}px`,
            width: `${footerHintsSlot.width}px`,
            height: `${footerHintsSlot.height}px`,
          }}
        >
          {muteShortcutLabel && (
            <span className="dlp-footer-bar-item">
              <span className="dlp-footer-bar-key">{muteShortcutLabel}</span>
              <span>{effectiveMuted ? "Unmute" : "Mute"}</span>
            </span>
          )}
          {mediaCycleShortcutLabel && (
            <span className="dlp-footer-bar-item">
              <span className="dlp-footer-bar-key">
                {mediaCycleShortcutLabel}
              </span>
              <span>{media.action}</span>
            </span>
          )}
          {toggleShortcutLabel && (
            <span className="dlp-footer-bar-item">
              <span className="dlp-footer-bar-key">{toggleShortcutLabel}</span>
              <span>Close Preview</span>
            </span>
          )}
        </div>
      )}

      <div
        className={`dlp-card dlp-card-split${settings.reduceMotion ? " dlp-reduce-motion" : ""}`}
        style={{
          left: `${pos.left}px`,
          top: `${pos.top}px`,
          width: `${pos.width}px`,
          height: `${pos.height}px`,
        }}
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
          muteShortcutLabel={muteShortcutLabel}
          deckBadge={deckBadge}
          protonBadge={protonBadge}
          volume={settings.trailerVolume}
          maxResolution={settings.maxResolution}
          docked
        />

        <div className="dlp-body">
          <div className="dlp-body-top">
            <div className="dlp-header-row">
              <h3 className="dlp-title">{title}</h3>
              {(localOnly || preview?.stale) && (
                <span className="dlp-offline">{localOnly ? "Offline" : "Cached"}</span>
              )}
            </div>

            {developerSubtitle && (
              <div className="dlp-subtitle">{developerSubtitle}</div>
            )}

            {statItems.length > 0 ? (
              <div className="dlp-stat-strip">
                {statItems}
              </div>
            ) : isLoading ? (
              <div className="dlp-shimmer" style={{ width: "62%" }} />
            ) : null}

            {(hltbLabel || libraryStatusLabel) && (
              <div className="dlp-stat-strip dlp-play-stats">
                {hltbLabel && <span className="dlp-hltb-text" title="HowLongToBeat">⏱ {hltbLabel}</span>}
                {libraryStatusLabel && <span className="dlp-library-status">{libraryStatusLabel}</span>}
              </div>
            )}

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

            {settings.showDescription &&
              (isLoading ? (
                <div
                  style={{ display: "flex", flexDirection: "column", gap: "6px" }}
                >
                  <div className="dlp-shimmer" style={{ width: "96%" }} />
                  <div className="dlp-shimmer" style={{ width: "84%" }} />
                  <div className="dlp-shimmer" style={{ width: "72%" }} />
                </div>
              ) : descriptionText ? (
                <AutoScrollDescription
                  text={descriptionText}
                  resetKey={`${target.appId}-${settings.splitWidth}`}
                  active={settings.descriptionSpeed > 0 && !settings.reduceMotion}
                  speed={settings.descriptionSpeed}
                />
              ) : null)}
          </div>

          {(showAchievementsRow || showInCardHints) && (
            <div className="dlp-footer-stack">
              {showAchievementsRow && achievements && (
                <div
                  className={`dlp-achievements${
                    achievements.percent === 100 ? " dlp-ach-complete" : ""
                  }`}
                >
                  <span className="dlp-ach-label">
                    <FaTrophy size={10} />
                    <span>
                      {achievements.achieved}/{achievements.total}
                    </span>
                  </span>
                  <div className="dlp-ach-bar">
                    <div
                      className="dlp-ach-fill"
                      style={{ width: `${achievements.percent}%` }}
                    />
                  </div>
                  <span className="dlp-ach-percent">
                    {achievements.percent}%
                  </span>
                </div>
              )}

              {showInCardHints && (
                <div className="dlp-hints-bar">
                  <span className="dlp-hint-item">
                    <span className="dlp-badge-key">A</span>
                    <span>Open</span>
                  </span>
                  {muteShortcutLabel && (
                      <span className="dlp-hint-item">
                        <span className="dlp-badge-key">
                          {muteShortcutLabel}
                        </span>
                        <span>{effectiveMuted ? "Unmute" : "Mute"}</span>
                      </span>
                    )}
                  {mediaCycleShortcutLabel && (
                    <span className="dlp-hint-item">
                      <span className="dlp-badge-key">
                        {mediaCycleShortcutLabel}
                      </span>
                      <span>{media.action}</span>
                    </span>
                  )}
                  {toggleShortcutLabel && (
                    <span className="dlp-hint-item">
                      <span className="dlp-badge-key">
                        {toggleShortcutLabel}
                      </span>
                      <span>Close</span>
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
};
