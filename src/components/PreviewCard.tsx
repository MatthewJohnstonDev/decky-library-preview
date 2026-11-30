import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FaDownload, FaPlay, FaStore, FaTrophy } from "react-icons/fa";
import type {
  AchievementProgress,
  CardTarget,
  GamePreviewData,
  HltbData,
  LocalAppOverview,
  PluginSettings,
  ViewportSize,
} from "../types";
import { computePreviewPosition } from "../utils/positioning";
import {
  formatDiskSize,
  formatHltbDisplay,
  formatPlaytime,
  formatReviewCount,
  getActionShortcutLabel,
  getDeckBadgeInfo,
  getMuteShortcutLabel,
  getProtonDbBadgeInfo,
  getReviewSentiment,
} from "../utils/reviewHelpers";
import { TrailerPlayer } from "./TrailerPlayer";

interface PreviewCardProps {
  target: CardTarget;
  viewport: ViewportSize;
  preview: GamePreviewData | null;
  localOverview: LocalAppOverview | null;
  hltb: HltbData | null;
  achievements?: AchievementProgress | null;
  minHoverElapsed: boolean;
  trailerMutedOverride?: boolean | null;
  settings: PluginSettings;
  onPrimaryAction?: () => void;
  onRevealedChange?: (revealed: boolean) => void;
}

export const PreviewCard: React.FC<PreviewCardProps> = ({
  target,
  viewport,
  preview,
  localOverview,
  hltb,
  achievements,
  minHoverElapsed,
  trailerMutedOverride,
  settings,
  onPrimaryAction,
  onRevealedChange,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);

  useEffect(() => {
    setMeasuredHeight(null);
  }, [target.appId, settings.cardWidth]);

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;

    const measure = () => {
      const h = Math.round(el.getBoundingClientRect().height || el.offsetHeight || 0);
      if (h > 0) {
        setMeasuredHeight((prev) =>
          prev !== null && Math.abs(prev - h) < 2 ? prev : h
        );
      }
    };

    measure();

    const ResizeObs =
      el.ownerDocument?.defaultView?.ResizeObserver ??
      (typeof ResizeObserver !== "undefined" ? ResizeObserver : null);
    if (!ResizeObs) return;

    const ro = new ResizeObs(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [
    target.appId,
    preview,
    hltb,
    achievements,
    localOverview,
    viewport.width,
    viewport.height,
    settings.cardWidth,
    settings.cardHeightMode,
    settings.cardHeight,
    settings.descriptionLines,
    settings.showAchievements,
    settings.showMetacritic,
    settings.showActionButton,
    settings.hltbDisplay,
  ]);

  const pos = computePreviewPosition(target.rect, viewport, {
    cardWidth: settings.cardWidth,
    cardHeight: settings.cardHeightMode === "manual" ? settings.cardHeight : 0,
    position: settings.cardPosition,
    descriptionLines: settings.descriptionLines,
    estimatedHeight: measuredHeight ?? undefined,
  });

  const isLoading = preview === null || preview.status === "loading";
  const isNonSteam =
    preview?.status === "non_steam" || localOverview?.isNonSteam === true;

  const [trailerState, setTrailerState] = useState<"loading" | "ready" | "fallback">(
    "loading"
  );
  const [fallbackTimedOut, setFallbackTimedOut] = useState(false);

  useEffect(() => {
    setTrailerState("loading");
    setFallbackTimedOut(false);
  }, [target.appId]);

  const shouldWaitForTrailer = Boolean(
    settings.waitForTrailerReady && settings.autoPlayTrailer && !isNonSteam
  );
  const hasTrailerCandidate = Boolean(
    preview?.trailer &&
      (preview.trailer.hlsUrl || preview.trailer.mp4Url || preview.trailer.webmUrl)
  );

  let mediaReady: boolean;
  if (!shouldWaitForTrailer) {
    mediaReady = !isLoading || fallbackTimedOut;
  } else if (isLoading) {
    mediaReady = fallbackTimedOut;
  } else if (!hasTrailerCandidate) {
    mediaReady = true;
  } else {
    mediaReady =
      trailerState === "ready" || trailerState === "fallback" || fallbackTimedOut;
  }

  useEffect(() => {
    if (!minHoverElapsed || mediaReady) return;
    const timeoutMs = shouldWaitForTrailer ? 3500 : 1500;
    const id = window.setTimeout(() => {
      setFallbackTimedOut(true);
    }, timeoutMs);
    return () => window.clearTimeout(id);
  }, [minHoverElapsed, mediaReady, shouldWaitForTrailer, target.appId]);

  const isRevealed = minHoverElapsed && mediaReady;

  useEffect(() => {
    onRevealedChange?.(isRevealed);
  }, [isRevealed, target.appId]);

  const title =
    preview?.title || localOverview?.displayName || `Steam App ${target.appId}`;

  const posterSet = new Set<string>();
  const addPoster = (url: string | null | undefined) => {
    if (typeof url === "string" && url.length > 0) {
      posterSet.add(url);
    }
  };

  if (isNonSteam) {
    // For Non-Steam apps, prioritize Hero -> Landscape -> Custom Capsule -> Card artwork
    for (const url of localOverview?.artworkCandidates ?? []) {
      addPoster(url);
    }
    addPoster(target.cardImageUrl);
  } else {
    addPoster(preview?.headerImage);
    addPoster(preview?.trailer?.thumbnail);
    for (const url of localOverview?.artworkCandidates ?? []) {
      addPoster(url);
    }
    addPoster(
      `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${target.appId}/header.jpg`
    );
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
  const effectiveDeckCategory =
    preview?.deckCategory || localOverview?.deckCategory || 0;
  const deckBadge = settings.showCompatibilityBadges
    ? getDeckBadgeInfo(effectiveDeckCategory)
    : null;
  const protonBadge =
    settings.showCompatibilityBadges && !isNonSteam
      ? getProtonDbBadgeInfo(preview?.protondbTier)
      : null;
  const diskSizeLabel = localOverview?.isInstalled
    ? formatDiskSize(localOverview.sizeOnDiskBytes)
    : null;
  const effectiveMuted = trailerMutedOverride ?? settings.muteTrailer;
  const muteShortcutLabel = getMuteShortcutLabel(settings.muteShortcut);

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

  return (
    <>
      {settings.dimBackground && isRevealed && (
        <div className="dlp-backdrop" aria-hidden="true" />
      )}
      <div
        ref={cardRef}
        className={`dlp-card${pos.height !== null ? " dlp-card-fixed-height" : ""}${
          isRevealed ? "" : " dlp-card-hidden"
        }`}
        aria-hidden={!isRevealed}
        style={{
          left: `${pos.left}px`,
          top: `${pos.top}px`,
          width: `${pos.width}px`,
          ...(pos.maxHeight ? { maxHeight: `${pos.maxHeight}px` } : {}),
          ...(pos.height !== null ? { height: `${pos.height}px` } : {}),
          transformOrigin: `${pos.originX} ${pos.originY}`,
        }}
      >
        <TrailerPlayer
          trailer={preview?.trailer ?? null}
          posterCandidates={posterCandidates}
          screenshots={preview?.screenshots}
          screenshotSlideshow={settings.screenshotSlideshow && !isNonSteam}
          fallbackTitle={title}
          autoPlay={settings.autoPlayTrailer && !isNonSteam}
          muted={effectiveMuted || !isRevealed}
          muteShortcutLabel={muteShortcutLabel}
          deckBadge={deckBadge}
          protonBadge={protonBadge}
          volume={settings.trailerVolume}
          maxResolution={settings.maxResolution}
          onReadyStateChange={setTrailerState}
        />

        <div className="dlp-body">
          <div className="dlp-header-row">
            <h3 className="dlp-title">{title}</h3>
            {preview?.releaseYear && (
              <span className="dlp-year">{preview.releaseYear}</span>
            )}
          </div>

          <div className="dlp-meta-stack">
            <div className="dlp-meta-row">
              {isNonSteam ? (
                <span className="dlp-review-pill dlp-review-neutral">
                  Non-Steam Game
                </span>
              ) : effectiveReviewDesc ? (
                <span className={`dlp-review-pill dlp-review-${sentiment}`}>
                  <span>{effectiveReviewDesc}</span>
                  {effectiveReviewPercent !== null && (
                    <span>({effectiveReviewPercent}%)</span>
                  )}
                  {reviewCountLabel && (
                    <span className="dlp-review-count">· {reviewCountLabel}</span>
                  )}
                </span>
              ) : isLoading ? (
                <div className="dlp-shimmer" style={{ width: "55%" }} />
              ) : (
                <span className="dlp-review-pill dlp-review-neutral">
                  No Steam Reviews
                </span>
              )}

              {settings.showMetacritic &&
                preview?.metacriticScore !== null &&
                preview?.metacriticScore !== undefined && (
                  <span className={metacriticClass} title="Metacritic">
                    MC: {preview.metacriticScore}
                  </span>
                )}
            </div>

            {hltbLabel && (
              <div className="dlp-meta-row">
                <span className="dlp-hltb-pill" title="HowLongToBeat">
                  {hltbLabel}
                </span>
              </div>
            )}

            {preview?.genres && preview.genres.length > 0 && (
              <div className="dlp-meta-row">
                {preview.genres.slice(0, 3).map((genre) => (
                  <span key={genre} className="dlp-genre-tag">
                    {genre}
                  </span>
                ))}
              </div>
            )}
          </div>

          {settings.descriptionLines > 0 &&
            (isLoading ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <div className="dlp-shimmer" style={{ width: "96%" }} />
                <div className="dlp-shimmer" style={{ width: "78%" }} />
              </div>
            ) : (
              <p
                className="dlp-description"
                style={{ WebkitLineClamp: settings.descriptionLines }}
              >
                {preview?.shortDescription || fallbackNotice}
              </p>
            ))}

          {settings.showAchievements &&
            !isNonSteam &&
            achievements &&
            achievements.total > 0 && (
              <div
                className={`dlp-achievements${
                  achievements.percent === 100 ? " dlp-ach-complete" : ""
                }`}
              >
                <div className="dlp-ach-header">
                  <span className="dlp-ach-label">
                    <FaTrophy size={10} />
                    <span>
                      {achievements.achieved} / {achievements.total} Achievements
                    </span>
                  </span>
                  <span className="dlp-ach-percent">{achievements.percent}%</span>
                </div>
                <div className="dlp-ach-bar">
                  <div
                    className="dlp-ach-fill"
                    style={{ width: `${achievements.percent}%` }}
                  />
                </div>
              </div>
            )}

          {(settings.showActionButton ||
            localOverview ||
            (preview?.developers && preview.developers.length > 0)) && (
            <div className="dlp-footer">
              <div className="dlp-footer-meta">
                {localOverview ? (
                  <>
                    <span className="dlp-status-badge">
                      {localOverview.isInstalled && (
                        <span className="dlp-installed-dot" />
                      )}
                      <span>
                        {localOverview.isInstalled ? "Installed" : "Not Installed"}
                      </span>
                    </span>
                    <span>· {formatPlaytime(localOverview.minutesPlayedForever)}</span>
                    {diskSizeLabel && <span>· {diskSizeLabel}</span>}
                  </>
                ) : (
                  <span>{preview?.developers.join(", ")}</span>
                )}
              </div>

              {settings.showActionButton && target.appId > 0 && (() => {
                const isOwned = Boolean(localOverview || isNonSteam);
                const canPlay = Boolean(localOverview?.isInstalled || isNonSteam);
                const shortcutLabel = getActionShortcutLabel(settings.actionShortcut);
                const actionClass = !isOwned
                  ? "dlp-action-store"
                  : canPlay
                    ? "dlp-action-play"
                    : "dlp-action-install";
                const actionText = !isOwned
                  ? "View in Store"
                  : canPlay
                    ? "Play"
                    : "Install";
                return (
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`dlp-action-btn ${actionClass}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPrimaryAction?.();
                    }}
                  >
                    {shortcutLabel && (
                      <span className="dlp-action-glyph">{shortcutLabel}</span>
                    )}
                    {!isOwned ? (
                      <FaStore size={10} />
                    ) : canPlay ? (
                      <FaPlay size={10} />
                    ) : (
                      <FaDownload size={10} />
                    )}
                    <span>{actionText}</span>
                  </button>
                );
              })()}
            </div>
          )}
        </div>
      </div>
    </>
  );
};
