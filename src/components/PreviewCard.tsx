import React from "react";
import { FaLinux, FaThumbsDown, FaThumbsUp } from "react-icons/fa";
import type {
  CardTarget,
  GamePreviewData,
  HltbData,
  LocalAppOverview,
  PluginSettings,
  ViewportSize,
} from "../types";
import { useArtworkTint } from "../utils/artworkTint";
import {
  compactMediaActionLabel,
  mediaState,
  resolveFooterHintsLayout,
} from "../utils/media";
import { computeSplitInspectorPosition, inspectorScale } from "../utils/positioning";
import {
  formatReviewCount,
  getDeckBadgeInfo,
  getHltbTimes,
  getProtonDbBadgeInfo,
  getReviewSentiment,
  getShortcutLabel,
  MEDIA_KEY,
  MUTE_KEY,
  PREVIEW_KEY,
} from "../utils/reviewHelpers";
import type { FooterHintsSlot } from "../utils/splitHost";
import { AutoScrollDetails } from "./AutoScrollDetails";
import { ClockIcon, DeckIcon, MixedReviewIcon, ProtonIcon, ShortcutIcon } from "./DetailIcons";
import { ShortcutButton } from "./ShortcutButton";
import { TrailerPlayer } from "./TrailerPlayer";

// Three or four lines. With less room than this, everything below the player scrolls together.
const MIN_DESCRIPTION_HEIGHT = 84;
// Below this width the title and ratings use a denser layout.
const NARROW_WIDTH = 340;

function normalizeTitleForCompare(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

interface PreviewCardProps {
  target: CardTarget;
  keyboardActive: boolean;
  storeAppId: number | null;
  viewport: ViewportSize;
  preview: GamePreviewData | null;
  localOverview: LocalAppOverview | null;
  hltb: HltbData | null;
  trailerMutedOverride?: boolean | null;
  trailerFailed?: boolean;
  onTrailerFailed?: (failed: boolean) => void;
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
  trailerFailed = false,
  onTrailerFailed,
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
  const isNarrow = pos.width < NARROW_WIDTH;
  const narrow = isNarrow ? " dlp-narrow" : "";

  const isLoading = preview === null || preview.status === "loading";
  const isNonSteam = storeAppId === null;

  const media = mediaState(
    preview,
    settings,
    mediaCycleIndex,
    deferTrailer,
    offline,
    trailerFailed
  );
  const localOnly = offline || preview?.offline;
  // Keep the name used in the library when a matched shortcut shows another store page's details.
  const title =
    (localOverview?.isNonSteam && localOverview.displayName) ||
    preview?.title || localOverview?.displayName || `Steam App ${target.appId}`;
  const heroicMatchTitle =
    localOverview?.isNonSteam &&
    storeAppId !== null &&
    preview?.title &&
    localOverview.displayName &&
    normalizeTitleForCompare(preview.title) !== normalizeTitleForCompare(localOverview.displayName)
      ? preview.title
      : null;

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
  // Wait for a Steam game's header so the tint changes once per game.
  const tint = useArtworkTint(!isNonSteam && cachedHeader === undefined ? null : posterCandidates);

  const effectiveReviewDesc =
    preview?.reviewScoreDesc || localOverview?.reviewScoreDesc || null;
  const effectiveReviewPercent =
    preview?.reviewPercent ?? localOverview?.reviewPercent ?? null;

  const sentiment = getReviewSentiment(
    effectiveReviewPercent,
    effectiveReviewDesc
  );
  const hltbTimes = getHltbTimes(hltb, settings.hltbDisplay);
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

  let statusNotice = "";
  if (!isLoading && !preview?.shortDescription) {
    if (isNonSteam) {
      // The shortcut label under the title already says this.
    } else if (localOnly && preview?.status !== "ok") {
      statusNotice = "Connect once to save this game’s details.";
    } else if (preview?.status === "rate_limited") {
      statusNotice = "Steam is limiting requests. Try again later.";
    } else if (preview?.status === "not_found") {
      statusNotice = "No Steam Store page found for this game.";
    } else if (preview?.status === "error") {
      statusNotice = "Couldn’t load store details. Try again later.";
    }
  }

  const recent = settings.showRecentReviews && !isNonSteam ? preview?.recentReviewPercent : null;
  const metacritic = settings.showMetacritic ? preview?.metacriticScore ?? null : null;

  const hintsLayout = resolveFooterHintsLayout(
    footerHintsSlot?.width,
    settings,
    keyboardActive
  );
  const renderHintsInFooterBar = Boolean(
    settings.showControlHints && footerHintsSlot && hintsLayout.location === "footer"
  );
  const showInCardHints = Boolean(
    settings.showControlHints && !renderHintsInFooterBar && !menuOpen
  );

  const hasReview = Boolean(effectiveReviewDesc) && !isNonSteam;
  const noReviews = !hasReview && !isNonSteam && Boolean(preview?.reviewsReady);
  const reviewsLoading =
    !hasReview &&
    !noReviews &&
    !isNonSteam &&
    (isLoading || (preview?.status === "ok" && preview.reviewsReady === false));
  const compatLoading =
    !isNonSteam &&
    isLoading &&
    settings.showCompatibilityBadges &&
    !deckBadge &&
    !protonBadge;
  const ReviewIcon =
    sentiment === "negative"
      ? FaThumbsDown
      : sentiment === "mixed"
        ? MixedReviewIcon
        : FaThumbsUp;
  const formattedReviewCount = formatReviewCount(preview?.totalReviews);

  const header = (
    <>
      <div className="dlp-header-row">
        <h3 className="dlp-title">{title}</h3>
        {(localOnly || preview?.stale) && (
          <span className="dlp-offline">{localOnly ? "Offline" : "Cached"}</span>
        )}
      </div>

      {heroicMatchTitle && (
        <div className="dlp-match-cue">Steam match · {heroicMatchTitle}</div>
      )}

      {settings.showGenres && preview?.genres && preview.genres.length > 0 && (
        <div className="dlp-genre-row">
          {preview.genres.slice(0, 3).map((genre) => (
            <span key={genre} className="dlp-genre">{genre}</span>
          ))}
        </div>
      )}

      {isNonSteam && !isLoading && (
        <div className="dlp-shortcut-label"><ShortcutIcon />Non-Steam shortcut</div>
      )}

      {(deckBadge || protonBadge) ? (
        <div className="dlp-compat">
          {deckBadge && (
            <span className={`dlp-chip dlp-deck-${deckBadge.tone}`}>
              <DeckIcon tone={deckBadge.tone} />{deckBadge.label}
            </span>
          )}
          {protonBadge && (
            <span className={`dlp-chip dlp-proton-${protonBadge.tier}`}>
              {protonBadge.tier === "native" ? <FaLinux className="dlp-icon-solid" /> : <ProtonIcon />}
              {protonBadge.label}
            </span>
          )}
        </div>
      ) : compatLoading ? (
        <div className="dlp-compat dlp-compat-loading" aria-hidden="true">
          <div className="dlp-shimmer dlp-chip-shimmer" />
          <div className="dlp-shimmer dlp-chip-shimmer" style={{ width: "42%" }} />
        </div>
      ) : null}

      {(hasReview || noReviews || recent != null || metacritic !== null) ? (
        <div className="dlp-scores">
          {hasReview && effectiveReviewPercent !== null && (
            <span className={`dlp-review-score dlp-review-${sentiment}`}>
              <ReviewIcon className="dlp-icon-solid" />{effectiveReviewPercent}%
            </span>
          )}
          {(hasReview || noReviews || recent != null) && (
            <div className="dlp-review-text">
              <strong className={`dlp-review-${hasReview ? sentiment : "neutral"}`}>
                {hasReview ? effectiveReviewDesc : noReviews ? "No Steam reviews" : "Steam reviews"}
              </strong>
              {recent != null ? (
                <span className="dlp-recent">
                  {hasReview ? "All · " : ""}Last 30 days{" "}
                  <b className={`dlp-review-${getReviewSentiment(recent, null)}`}>{recent}%</b>
                </span>
              ) : hasReview && (
                <span>
                  {formattedReviewCount ? `${formattedReviewCount} Steam reviews` : "Steam reviews"}
                </span>
              )}
            </div>
          )}
          {metacritic !== null && (
            <span className={metacriticClass} role="img" aria-label={`Metacritic ${metacritic} out of 100`}>
              <span className="dlp-metacritic-mark">m</span>{metacritic}
            </span>
          )}
        </div>
      ) : reviewsLoading ? (
        <div className="dlp-scores dlp-scores-loading" aria-hidden="true">
          <div className="dlp-shimmer dlp-score-shimmer" />
          <div className="dlp-review-text" style={{ flex: 1 }}>
            <div className="dlp-shimmer" style={{ width: "62%" }} />
            <div className="dlp-shimmer" style={{ width: "44%" }} />
          </div>
        </div>
      ) : null}
    </>
  );

  const description = isLoading && settings.showDescription ? (
    <div className="dlp-description dlp-description-loading">
      <div className="dlp-shimmer" style={{ width: "96%" }} />
      <div className="dlp-shimmer" style={{ width: "84%" }} />
      <div className="dlp-shimmer" style={{ width: "72%" }} />
    </div>
  ) : settings.showDescription && preview?.shortDescription ? (
    <p className="dlp-description">{preview.shortDescription}</p>
  ) : statusNotice ? (
    <p className="dlp-description dlp-status-notice" role="status">{statusNotice}</p>
  ) : null;

  const times = hltbTimes.length > 0 && (
    <div className={`dlp-times${hltbTimes.length > 1 ? " dlp-times-columns" : ""}`} title="HowLongToBeat">
      <ClockIcon />
      {hltbTimes.map(({ label, time }) => (
        <div key={label} className="dlp-time">
          <b>{time}</b>{" "}
          <span>{isNarrow && hltbTimes.length > 1 && label === "Completionist" ? "100%" : label}</span>
        </div>
      ))}
    </div>
  );

  const controls = (variant: "footer" | "card", compact = false) => {
    const mediaLabel = compact ? compactMediaActionLabel(media.action) : media.action;
    const closeLabel = variant === "footer" && !compact ? "Close Preview" : "Close";
    return (
      <>
        {muteShortcutLabel && (
          <ShortcutButton action="mute" shortcut={muteShortcutLabel} variant={variant}>
            {effectiveMuted ? "Unmute" : "Mute"}
          </ShortcutButton>
        )}
        {mediaCycleShortcutLabel && mediaLabel && (
          <ShortcutButton action="cycle" shortcut={mediaCycleShortcutLabel} variant={variant}>
            {mediaLabel}
          </ShortcutButton>
        )}
        {toggleShortcutLabel && (
          <ShortcutButton action="close" shortcut={toggleShortcutLabel} variant={variant}>
            {closeLabel}
          </ShortcutButton>
        )}
      </>
    );
  };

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
          {controls("footer", hintsLayout.compact)}
        </div>
      )}

      <div
        className={`dlp-card dlp-card-split${density}${narrow}${settings.reduceMotion ? " dlp-reduce-motion" : ""}`}
        style={{
          left: `${pos.left}px`,
          top: `${pos.top}px`,
          width: `${pos.width}px`,
          height: `${pos.height}px`,
          "--dlp-scale": scale,
        } as React.CSSProperties}
      >
        <div className="dlp-tint" style={{ backgroundColor: tint ?? undefined }} />
        <TrailerPlayer
          trailer={media.trailer}
          trailerLabel={media.trailerLabel}
          posterCandidates={posterCandidates}
          screenshots={media.slides}
          slideStart={media.slideStart}
          reduceMotion={settings.reduceMotion}
          fallbackTitle={title}
          collapseWhenEmpty={isNonSteam && !media.trailer && media.slides.length === 0}
          onDemandActive={media.onDemandActive}
          muted={effectiveMuted}
          menuOpen={menuOpen}
          volume={settings.trailerVolume}
          maxResolution={settings.maxResolution}
          inspectorWidth={pos.width}
          inspectorHeight={pos.height}
          onTrailerFailed={onTrailerFailed}
        />

        <AutoScrollDetails
          key={target.appId}
          active={settings.descriptionSpeed > 0 && !settings.reduceMotion}
          reduceMotion={settings.reduceMotion}
          speed={settings.descriptionSpeed * scale}
          minDescription={MIN_DESCRIPTION_HEIGHT * scale}
          menuOpen={menuOpen}
          header={header}
          footer={times}
          hints={showInCardHints && (
            <div className="dlp-hints-bar">
              <ShortcutButton action="open" shortcut={keyboardActive ? "Enter" : "A"} variant="card">
                Open
              </ShortcutButton>
              {controls("card")}
            </div>
          )}
        >
          {description}
        </AutoScrollDetails>
      </div>
    </>
  );
};
