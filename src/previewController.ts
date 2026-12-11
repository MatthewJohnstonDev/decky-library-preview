import { fetchCacheStats, fetchGamePreview, fetchHltbTime } from "./api";
import { diagnosticsStore } from "./diagnosticsStore";
import { settingsStore } from "./settingsStore";
import {
  buildPreviewStyles,
  PREVIEW_STYLE_ELEMENT_ID,
} from "./styles/previewStyles";
import {
  DEFAULT_SETTINGS,
  type AchievementProgress,
  type CardTarget,
  type DockSide,
  type FocusedCardPrompt,
  type GamePreviewData,
  type HltbData,
  type LocalAppOverview,
  type PluginSettings,
  type RectBox,
  type ViewportSize,
} from "./types";
import {
  extractAppIdFromCard,
  findCardElementFromNode,
  isLikelyLibraryCardElement,
  isNonSteamAppId,
  type FoundCardMatch,
} from "./utils/appIdExtractor";
import {
  isSplitPosition,
  isStickyPanelPosition,
} from "./utils/positioning";
import {
  buildSplitActiveCss,
  classifySplitHostMode,
  describeSplitHost,
  resolveSplitHostElement,
  resolveSteamChromeClasses,
  resolveSteamChromeMetrics,
  resolveSteamSplitClasses,
  SPLIT_ACTIVE_CLASS,
  SPLIT_HEADER_ATTR,
  SPLIT_HOST_ATTR,
  SPLIT_WIDTH_CSS_VAR,
  type FooterHintsSlot,
  type SteamChromeClasses,
} from "./utils/splitHost";
import {
  closeSideMenusSafe,
  fetchAppAchievements,
  getCurrentPathname,
  getFocusedGamepadElement,
  getLocalAppOverview,
  hasBlockingModalOrMenu,
  isPreviewAllowedOnRoute,
  isSideMenuOpen,
  resolveSPWindow,
} from "./utils/steamClient";
import {
  computePreloadDelayMs,
  computeVideoPrebufferDelayMs,
  getShortcutButtonCode,
} from "./utils/reviewHelpers";
import { AsyncLruCache } from "./utils/memoryCache";
import { getFocusNavController } from "@decky/ui";

const MAX_MEMORY_CACHE = 80;
const ACHIEVEMENT_CACHE_TTL_MS = 2 * 60 * 1000;
const ACHIEVEMENT_NULL_RETRY_TTL_MS = 15 * 1000;
const STICKY_SWITCH_DEBOUNCE_MS = 180;
const FOCUS_LOSS_GRACE_MS = 380;
const PORTAL_ROOT_ID = "decky-library-preview-root";

export interface PreviewOverlayState {
  portalContainer: HTMLElement | null;
  activeTarget: CardTarget | null;
  focusedPrompt: FocusedCardPrompt | null;
  sessionOpen: boolean;
  activePreview: GamePreviewData | null;
  activeLocalOverview: LocalAppOverview | null;
  activeHltb: HltbData | null;
  activeAchievements: AchievementProgress | null;
  activeMinHoverElapsed: boolean;
  activeRevealed: boolean;
  activeTrailerMuted: boolean | null;
  activeMediaCycleIndex: number;
  activeDockSide: DockSide | null;
  chromeHeaderHeight: number;
  chromeFooterHeight: number;
  footerHintsSlot: FooterHintsSlot | null;
  viewport: ViewportSize;
  settings: PluginSettings;
}

type OverlayListener = (state: PreviewOverlayState) => void;
export type FallbackMountFn = (container: HTMLElement) => () => void;

function toRectBox(rect: DOMRect): RectBox {
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    right: rect.right,
    bottom: rect.bottom,
  };
}

function summarizeElement(el: Element | null | undefined): string {
  if (!el || el.nodeType !== 1) return "none";
  const tag = String((el as HTMLElement).tagName || "EL").toUpperCase();
  let dims = "";
  try {
    const r = (el as HTMLElement).getBoundingClientRect();
    dims = `${Math.round(r.width)}x${Math.round(r.height)}`;
  } catch {
    dims = "?";
  }
  const hasImg =
    tag === "IMG" ||
    (typeof el.querySelector === "function" && el.querySelector("img") !== null);
  return `${tag} ${dims}${hasImg ? " img" : ""}`;
}

class PreviewController {
  private started = false;
  private state: PreviewOverlayState = {
    portalContainer: null,
    activeTarget: null,
    focusedPrompt: null,
    sessionOpen: false,
    activePreview: null,
    activeLocalOverview: null,
    activeHltb: null,
    activeAchievements: null,
    activeMinHoverElapsed: false,
    activeRevealed: false,
    activeTrailerMuted: null,
    activeMediaCycleIndex: 0,
    activeDockSide: null,
    chromeHeaderHeight: 48,
    chromeFooterHeight: 48,
    footerHintsSlot: null,
    viewport: { width: 1280, height: 800 },
    settings: { ...DEFAULT_SETTINGS },
  };

  private listeners: Set<OverlayListener> = new Set();
  private memoryCache = new AsyncLruCache<number, GamePreviewData>({
    maxEntries: MAX_MEMORY_CACHE,
    shouldCache: (result) =>
      result.status === "ok" || result.status === "not_found",
  });
  private hltbCache = new AsyncLruCache<string, HltbData>({
    maxEntries: MAX_MEMORY_CACHE,
    shouldCache: (result) =>
      result.status === "ok" || result.status === "not_found",
  });
  private achievementCache = new AsyncLruCache<number, AchievementProgress | null>({
    maxEntries: MAX_MEMORY_CACHE,
    getTtlMs: (result) =>
      result === null ? ACHIEVEMENT_NULL_RETRY_TTL_MS : ACHIEVEMENT_CACHE_TTL_MS,
  });
  private preloadedImages: Set<string> = new Set();
  private hoverTimerId: number | null = null;
  private stageTimerId: number | null = null;
  private preloadTimerId: number | null = null;
  private stickySwitchTimerId: number | null = null;
  private focusLossTimerId: number | null = null;
  private testTimerId: number | null = null;
  private spPollTimerId: number | null = null;
  private fallbackTimerId: number | null = null;
  private candidateEl: HTMLElement | null = null;
  private currentFocusedMatch: FoundCardMatch | null = null;
  private pointerHoverMatch: FoundCardMatch | null = null;
  private isTestPreview = false;
  private hasUserInteracted = false;
  private initialSuppressedEl: HTMLElement | null = null;
  private initialSuppressedAppId: number | null = null;
  private spWin: Window | null = null;
  private spCleanup: (() => void) | null = null;
  private settingsUnsub: (() => void) | null = null;
  private fallbackUnmount: (() => void) | null = null;
  private mountFallbackFn: FallbackMountFn | null = null;
  private steamSplitClasses: string[] = [];
  private steamChromeClasses: SteamChromeClasses = {
    headerAnchorClasses: [],
    footerClasses: [],
    quickAccessFooterClasses: [],
    footerSpacerClasses: [],
    footerLegendClasses: [],
  };
  private splitHostEl: HTMLElement | null = null;
  private splitHeaderEl: HTMLElement | null = null;
  private splitWasActive = false;

  getState(): PreviewOverlayState {
    return this.state;
  }

  subscribe(listener: OverlayListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(patch: Partial<PreviewOverlayState>): void {
    this.state = { ...this.state, ...patch };
    this.syncSplitLayout();
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch (err) {
        diagnosticsStore.update({ lastError: String(err) });
      }
    }
  }

  private clearSplitHost(): void {
    if (this.splitHostEl) {
      try {
        this.splitHostEl.removeAttribute(SPLIT_HOST_ATTR);
      } catch {
        // Ignore detached node
      }
      this.splitHostEl = null;
    }
  }

  private clearSplitHeader(): void {
    if (this.splitHeaderEl) {
      try {
        this.splitHeaderEl.removeAttribute(SPLIT_HEADER_ATTR);
      } catch {
        // Ignore detached node
      }
      this.splitHeaderEl = null;
    }
  }

  private syncSplitLayout(): void {
    const spWin = this.spWin;
    const spDoc = spWin?.document;
    const docEl = spDoc?.documentElement;
    if (!spWin || !spDoc || !docEl) {
      this.clearSplitHost();
      this.clearSplitHeader();
      this.splitWasActive = false;
      this.state = {
        ...this.state,
        chromeHeaderHeight: 48,
        chromeFooterHeight: 48,
        footerHintsSlot: null,
      };
      diagnosticsStore.update({ splitHost: "none" });
      return;
    }

    const vw = spWin.innerWidth || this.state.viewport.width || 1280;
    const vh = spWin.innerHeight || this.state.viewport.height || 800;

    const shouldBeSplit = Boolean(
      this.started &&
        this.state.settings.enabled &&
        isSplitPosition(this.state.settings.cardPosition) &&
        this.state.activeTarget !== null &&
        this.state.activeRevealed
    );

    const needsChromeMetrics = Boolean(
      this.started &&
        this.state.settings.enabled &&
        (shouldBeSplit ||
          (this.state.activeTarget !== null &&
            isSplitPosition(this.state.settings.cardPosition)) ||
          this.state.focusedPrompt !== null)
    );

    const chromeMetrics = needsChromeMetrics
      ? resolveSteamChromeMetrics(
          spDoc,
          this.steamChromeClasses,
          vw,
          vh,
          PORTAL_ROOT_ID
        )
      : null;

    if (chromeMetrics) {
      this.state = {
        ...this.state,
        chromeHeaderHeight: chromeMetrics.headerHeight,
        chromeFooterHeight: chromeMetrics.footerHeight,
        footerHintsSlot: chromeMetrics.footerHintsSlot,
      };
    } else if (this.state.footerHintsSlot !== null) {
      this.state = {
        ...this.state,
        footerHintsSlot: null,
      };
    }

    if (!shouldBeSplit) {
      this.clearSplitHost();
      this.clearSplitHeader();
      if (this.splitWasActive) {
        docEl.classList.remove(SPLIT_ACTIVE_CLASS);
        docEl.style.removeProperty(SPLIT_WIDTH_CSS_VAR);
        this.splitWasActive = false;
      }
      diagnosticsStore.update({ splitHost: "none" });
      return;
    }

    const clampedWidth = Math.min(
      Math.max(340, this.state.settings.splitWidth || 460),
      Math.max(340, Math.round(vw * 0.5))
    );

    const targetEl = this.state.activeTarget?.element ?? null;
    let nextHost: HTMLElement | null = null;

    // Keep the existing host if it is still connected and contains the focused card
    if (
      this.splitHostEl &&
      this.splitHostEl.isConnected &&
      targetEl &&
      targetEl !== spDoc.body &&
      this.splitHostEl.contains(targetEl)
    ) {
      nextHost = this.splitHostEl;
    } else if (targetEl) {
      nextHost = resolveSplitHostElement(
        targetEl,
        spDoc,
        this.steamSplitClasses,
        vw,
        PORTAL_ROOT_ID
      );
    }

    let hostMode: "flow" | "abs" | null = null;
    if (nextHost !== this.splitHostEl) {
      this.clearSplitHost();
      if (nextHost) {
        hostMode = classifySplitHostMode(nextHost, spDoc);
        nextHost.setAttribute(SPLIT_HOST_ATTR, hostMode);
        this.splitHostEl = nextHost;
      }
    } else if (this.splitHostEl) {
      const existingAttr = this.splitHostEl.getAttribute(SPLIT_HOST_ATTR);
      hostMode = existingAttr === "abs" ? "abs" : "flow";
    }

    // Unify Steam's top Header bar background across full viewport width
    const nextHeader = chromeMetrics?.headerEl ?? null;
    if (nextHeader !== this.splitHeaderEl) {
      this.clearSplitHeader();
      if (nextHeader) {
        nextHeader.setAttribute(SPLIT_HEADER_ATTR, "1");
        this.splitHeaderEl = nextHeader;
      }
    }

    docEl.style.setProperty(SPLIT_WIDTH_CSS_VAR, `${clampedWidth}px`);
    docEl.classList.add(SPLIT_ACTIVE_CLASS);
    this.splitWasActive = true;
    diagnosticsStore.update({
      splitHost: describeSplitHost(this.splitHostEl, hostMode),
    });
  }

  start(mountFallback?: FallbackMountFn): void {
    if (this.started) return;
    this.started = true;
    this.mountFallbackFn = mountFallback ?? null;
    this.hasUserInteracted = false;
    this.initialSuppressedEl = null;
    this.initialSuppressedAppId = null;

    diagnosticsStore.update({
      lastState: "controller-started",
      lastError: null,
    });

    void settingsStore.init();
    this.settingsUnsub = settingsStore.subscribe((next) => {
      this.setState({ settings: next });
      if (!next.enabled) {
        this.dismissPreview("disabled");
      }
    });

    void this.checkBackend();
    this.beginSPAttachLoop();
  }

  stop(): void {
    this.started = false;
    this.clearHoverTimer();
    this.clearStickyTimers();
    this.clearTestTimer();

    if (this.spPollTimerId !== null) {
      window.clearInterval(this.spPollTimerId);
      this.spPollTimerId = null;
    }
    if (this.fallbackTimerId !== null) {
      window.clearTimeout(this.fallbackTimerId);
      this.fallbackTimerId = null;
    }
    if (this.settingsUnsub) {
      this.settingsUnsub();
      this.settingsUnsub = null;
    }
    if (this.fallbackUnmount) {
      try {
        this.fallbackUnmount();
      } catch {
        // Ignore
      }
      this.fallbackUnmount = null;
    }
    if (this.spCleanup) {
      this.spCleanup();
      this.spCleanup = null;
    }

    this.spWin = null;
    this.candidateEl = null;
    this.currentFocusedMatch = null;
    this.isTestPreview = false;
    this.hasUserInteracted = false;
    this.initialSuppressedEl = null;
    this.initialSuppressedAppId = null;
    this.setState({
      portalContainer: null,
      activeTarget: null,
      focusedPrompt: null,
      sessionOpen: false,
      activePreview: null,
      activeLocalOverview: null,
      activeHltb: null,
      activeAchievements: null,
      activeMinHoverElapsed: false,
      activeRevealed: false,
      activeTrailerMuted: null,
      activeMediaCycleIndex: 0,
      activeDockSide: null,
    });
    diagnosticsStore.update({
      spConnected: false,
      renderMode: "none",
      lastState: "stopped",
    });
  }

  toggleActiveTrailerMute(): void {
    if (!this.state.activeTarget || !this.state.settings.autoPlayTrailer) return;
    const currentMuted =
      this.state.activeTrailerMuted ?? this.state.settings.muteTrailer;
    this.setState({ activeTrailerMuted: !currentMuted });
  }

  cycleActiveMedia(): void {
    if (!this.state.activeTarget) return;
    this.setState({
      activeMediaCycleIndex: this.state.activeMediaCycleIndex + 1,
    });
  }

  setDockSide(side: DockSide | null): void {
    if (this.state.activeDockSide !== side) {
      this.setState({ activeDockSide: side });
    }
  }

  setCardRevealed(appId: number, revealed: boolean): void {
    if (this.state.activeTarget?.appId !== appId) return;
    if (this.state.activeRevealed !== revealed) {
      this.setState({
        activeRevealed: revealed,
        sessionOpen: revealed ? true : this.state.sessionOpen,
      });
      diagnosticsStore.update({
        lastState: revealed ? "showing" : "buffering-trailer",
      });
    }
  }

  private async checkBackend(): Promise<void> {
    try {
      const stats = await fetchCacheStats();
      diagnosticsStore.update({
        backendStatus: `ok (${stats.entries} cached)`,
      });
    } catch (err) {
      diagnosticsStore.update({
        backendStatus: `err: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  private beginSPAttachLoop(): void {
    const tryAttach = () => {
      if (!this.started) return true;
      const resolved = resolveSPWindow();
      if (resolved) {
        this.attachToSPWindow(resolved);
        return true;
      }
      return false;
    };

    if (tryAttach()) return;

    diagnosticsStore.update({
      spConnected: false,
      lastState: "waiting-for-sp-window",
    });

    this.spPollTimerId = window.setInterval(() => {
      if (tryAttach() && this.spPollTimerId !== null) {
        window.clearInterval(this.spPollTimerId);
        this.spPollTimerId = null;
      }
    }, 500);
  }

  private clearHoverTimer(): void {
    if (this.hoverTimerId !== null) {
      window.clearTimeout(this.hoverTimerId);
      this.hoverTimerId = null;
    }
    if (this.stageTimerId !== null) {
      window.clearTimeout(this.stageTimerId);
      this.stageTimerId = null;
    }
    if (this.preloadTimerId !== null) {
      window.clearTimeout(this.preloadTimerId);
      this.preloadTimerId = null;
    }
  }

  private clearStickyTimers(): void {
    if (this.stickySwitchTimerId !== null) {
      window.clearTimeout(this.stickySwitchTimerId);
      this.stickySwitchTimerId = null;
    }
    if (this.focusLossTimerId !== null) {
      window.clearTimeout(this.focusLossTimerId);
      this.focusLossTimerId = null;
    }
  }

  private clearTestTimer(): void {
    if (this.testTimerId !== null) {
      window.clearTimeout(this.testTimerId);
      this.testTimerId = null;
    }
  }

  private dismissPreview(reason = "idle", preservePrompt = false): void {
    this.clearHoverTimer();
    this.clearStickyTimers();
    this.clearTestTimer();
    this.isTestPreview = false;
    this.candidateEl = null;

    const nextPrompt =
      preservePrompt && this.currentFocusedMatch
        ? {
            appId: this.currentFocusedMatch.appId,
            title: getLocalAppOverview(this.currentFocusedMatch.appId)?.displayName || null,
          }
        : null;

    this.setState({
      activeTarget: null,
      focusedPrompt: nextPrompt,
      sessionOpen: false,
      activePreview: null,
      activeLocalOverview: null,
      activeHltb: null,
      activeAchievements: null,
      activeMinHoverElapsed: false,
      activeRevealed: false,
      activeTrailerMuted: null,
      activeMediaCycleIndex: 0,
      activeDockSide: null,
    });
    diagnosticsStore.update({ lastState: reason });
  }

  private preloadImage(url: string | null | undefined): void {
    if (!url || this.preloadedImages.has(url)) return;
    if (this.preloadedImages.size >= 120) {
      const oldest = this.preloadedImages.values().next().value;
      if (oldest !== undefined) {
        this.preloadedImages.delete(oldest);
      }
    }
    this.preloadedImages.add(url);
    try {
      const ImgCtor =
        (this.spWin as unknown as { Image?: typeof Image } | null)?.Image ||
        window.Image;
      const img = new ImgCtor();
      img.decoding = "async";
      img.src = url;
    } catch {
      // Ignore image warm-up errors
    }
  }

  clearMemoryCache(): void {
    this.memoryCache.clear();
    this.hltbCache.clear();
    this.achievementCache.clear();
    this.preloadedImages.clear();
  }

  private fetchPreviewCached(appId: number): Promise<GamePreviewData> {
    return this.memoryCache.getOrFetch(appId, () => fetchGamePreview(appId));
  }

  private fetchHltbCached(appId: number, gameName: string): Promise<HltbData> {
    const cacheKey = `${appId}:${gameName.trim().toLowerCase()}`;
    return this.hltbCache.getOrFetch(cacheKey, () =>
      fetchHltbTime(appId, gameName)
    );
  }

  private fetchAchievementsCached(
    appId: number
  ): Promise<AchievementProgress | null> {
    return this.achievementCache.getOrFetch(appId, () =>
      fetchAppAchievements(appId)
    );
  }

  private async loadAchievementsForApp(appId: number): Promise<void> {
    try {
      const result = await this.fetchAchievementsCached(appId);
      if (this.state.activeTarget?.appId === appId) {
        this.setState({ activeAchievements: result });
      }
    } catch {
      // Achievements are a non-blocking enhancement
    }
  }

  private async preloadForApp(
    appId: number,
    overview: LocalAppOverview | null
  ): Promise<void> {
    const isNonSteam = isNonSteamAppId(appId) || overview?.isNonSteam === true;
    if (isNonSteam) {
      this.preloadImage(overview?.artworkCandidates?.[0]);
      if (this.state.settings.hltbDisplay !== "off" && overview?.displayName) {
        try {
          await this.fetchHltbCached(appId, overview.displayName);
        } catch {
          // Ignore speculative preload errors
        }
      }
      return;
    }

    this.preloadImage(
      `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`
    );

    if (overview !== null) {
      void this.fetchAchievementsCached(appId).catch(() => {});
    }

    if (this.state.settings.hltbDisplay !== "off" && overview?.displayName) {
      void this.fetchHltbCached(appId, overview.displayName).catch(() => {});
    }

    try {
      const result = await this.fetchPreviewCached(appId);
      this.preloadImage(result.headerImage);
      this.preloadImage(result.trailer?.thumbnail);
      if (
        this.state.settings.hltbDisplay !== "off" &&
        !overview?.displayName &&
        result.title
      ) {
        void this.fetchHltbCached(appId, result.title).catch(() => {});
      }
    } catch {
      // Ignore speculative preload errors
    }
  }

  private async loadHltbForApp(appId: number, gameName: string | null): Promise<void> {
    if (this.state.settings.hltbDisplay === "off" || !gameName) {
      return;
    }
    try {
      const result = await this.fetchHltbCached(appId, gameName);
      if (this.state.activeTarget?.appId === appId) {
        this.setState({ activeHltb: result });
      }
    } catch {
      // HLTB lookup is non-blocking enhancement
    }
  }

  private async loadPreviewForApp(appId: number): Promise<void> {
    const overview = getLocalAppOverview(appId);
    this.setState({
      activeLocalOverview: overview,
      activeHltb: null,
      activeAchievements: null,
    });
    diagnosticsStore.update({
      lastAppId: appId,
      lastTitle: overview?.displayName || null,
      lastState: "showing",
    });

    if (overview?.displayName) {
      void this.loadHltbForApp(appId, overview.displayName);
    }

    const isNonSteam = isNonSteamAppId(appId) || overview?.isNonSteam;
    if (!isNonSteam && overview !== null) {
      void this.loadAchievementsForApp(appId);
    }

    if (isNonSteam) {
      this.setState({
        activePreview: {
          appId,
          status: "non_steam",
          title: overview?.displayName || null,
          shortDescription: "",
          headerImage: null,
          genres: [],
          releaseYear: null,
          metacriticScore: null,
          developers: [],
          reviewScoreDesc: null,
          reviewPercent: null,
          totalReviews: 0,
          deckCategory: overview?.deckCategory ?? 0,
          protondbTier: null,
          trailer: null,
          trailers: [],
          screenshots: [],
          cached: false,
        },
      });
      return;
    }

    const cached = this.memoryCache.get(appId);
    if (cached) {
      this.setState({ activePreview: cached });
      if (cached.title) {
        diagnosticsStore.update({ lastTitle: cached.title });
        if (!overview?.displayName) {
          void this.loadHltbForApp(appId, cached.title);
        }
      }
      return;
    }

    this.setState({
      activePreview: {
        appId,
        status: "loading",
        title: overview?.displayName || null,
        shortDescription: "",
        headerImage: null,
        genres: [],
        releaseYear: null,
        metacriticScore: null,
        developers: [],
        reviewScoreDesc: null,
        reviewPercent: null,
        totalReviews: 0,
        deckCategory: overview?.deckCategory ?? 0,
        protondbTier: null,
        trailer: null,
        trailers: [],
        screenshots: [],
        cached: false,
      },
    });

    try {
      const result = await this.fetchPreviewCached(appId);
      if (this.state.activeTarget?.appId === appId) {
        this.setState({ activePreview: result });
        if (result.title) {
          diagnosticsStore.update({ lastTitle: result.title });
          if (!overview?.displayName) {
            void this.loadHltbForApp(appId, result.title);
          }
        }
      }
    } catch (err) {
      diagnosticsStore.update({
        lastError: `fetchGamePreview(${appId}): ${err instanceof Error ? err.message : String(err)}`,
      });
      if (this.state.activeTarget?.appId === appId) {
        this.setState({
          activePreview: {
            appId,
            status: "error",
            title: overview?.displayName || null,
            shortDescription: "",
            headerImage: null,
            genres: [],
            releaseYear: null,
            metacriticScore: null,
            developers: [],
            reviewScoreDesc: null,
            reviewPercent: null,
            totalReviews: 0,
            deckCategory: overview?.deckCategory ?? 0,
            protondbTier: null,
            trailer: null,
            trailers: [],
            screenshots: [],
            cached: false,
          },
        });
      }
    }
  }

  private attachToSPWindow(spWin: Window): void {
    const spDoc = spWin.document;
    if (!spDoc || !spDoc.head || !spDoc.body) return;

    this.spWin = spWin;
    diagnosticsStore.update({
      spConnected: true,
      windowTitle: spDoc.title || "SP",
      lastState: "attached",
    });

    this.steamSplitClasses = resolveSteamSplitClasses();
    this.steamChromeClasses = resolveSteamChromeClasses();
    const compiledStyles = buildPreviewStyles(buildSplitActiveCss());

    let styleEl = spDoc.getElementById(
      PREVIEW_STYLE_ELEMENT_ID
    ) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = spDoc.createElement("style");
      styleEl.id = PREVIEW_STYLE_ELEMENT_ID;
      spDoc.head.appendChild(styleEl);
    }
    if (styleEl.textContent !== compiledStyles) {
      styleEl.textContent = compiledStyles;
    }

    let rootEl = spDoc.getElementById(PORTAL_ROOT_ID) as HTMLElement | null;
    if (!rootEl) {
      rootEl = spDoc.createElement("div");
      rootEl.id = PORTAL_ROOT_ID;
      spDoc.body.appendChild(rootEl);
    }

    const updateViewport = () => {
      this.setState({
        viewport: {
          width: spWin.innerWidth || 1280,
          height: spWin.innerHeight || 800,
        },
      });
    };
    updateViewport();
    this.setState({ portalContainer: rootEl });

    // If routerHook.addGlobalComponent didn't mount LibraryPreviewHost within 1.5s,
    // fall back to rendering directly into #decky-library-preview-root inside SP.
    this.fallbackTimerId = window.setTimeout(() => {
      this.fallbackTimerId = null;
      if (
        this.started &&
        !diagnosticsStore.getSnapshot().hostMounted &&
        !this.fallbackUnmount &&
        this.mountFallbackFn &&
        rootEl
      ) {
        try {
          this.fallbackUnmount = this.mountFallbackFn(rootEl);
          diagnosticsStore.update({ renderMode: "fallback" });
        } catch (err) {
          diagnosticsStore.update({
            lastError: `fallback-mount: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
    }, 1500);

    const resolveFocusedMatch = (): FoundCardMatch | null => {
      if (
        this.state.settings.triggerOnPointerHover &&
        this.pointerHoverMatch &&
        this.pointerHoverMatch.element.isConnected &&
        this.pointerHoverMatch.element.matches?.(":hover")
      ) {
        diagnosticsStore.update({
          focusedSummary: summarizeElement(this.pointerHoverMatch.element),
        });
        return this.pointerHoverMatch;
      }

      const activeEl = spDoc.activeElement;
      if (activeEl && activeEl !== spDoc.body) {
        if (rootEl?.contains(activeEl) && this.state.activeTarget) {
          return {
            element: this.state.activeTarget.element,
            appId: this.state.activeTarget.appId,
          };
        }
        diagnosticsStore.update({ focusedSummary: summarizeElement(activeEl) });
        const fromActive = findCardElementFromNode(activeEl);
        if (fromActive) return fromActive;
      }

      const navEl = getFocusedGamepadElement();
      if (navEl) {
        if (!activeEl || activeEl === spDoc.body) {
          diagnosticsStore.update({ focusedSummary: summarizeElement(navEl) });
        }
        const fromNav = findCardElementFromNode(navEl);
        if (fromNav) return fromNav;
      }

      const focusedNodes = spDoc.querySelectorAll(".gpfocus");
      if (focusedNodes.length > 0) {
        const lastFocused = focusedNodes[focusedNodes.length - 1];
        if (!navEl && (!activeEl || activeEl === spDoc.body)) {
          diagnosticsStore.update({ focusedSummary: summarizeElement(lastFocused) });
        }
        for (let i = focusedNodes.length - 1; i >= 0; i -= 1) {
          const fromClass = findCardElementFromNode(focusedNodes[i]);
          if (fromClass) return fromClass;
        }
      } else if (!navEl && (!activeEl || activeEl === spDoc.body)) {
        diagnosticsStore.update({ focusedSummary: "none" });
      }

      return null;
    };

    const isElementStillTargeted = (
      el: HTMLElement,
      latestSettings: PluginSettings
    ): boolean => {
      if (!el.isConnected) return false;
      const activeEl = spDoc.activeElement;
      if (activeEl && (activeEl === el || el.contains(activeEl))) {
        return true;
      }
      const navFocused = getFocusedGamepadElement();
      if (navFocused && (navFocused === el || el.contains(navFocused))) {
        return true;
      }
      if (
        el.classList?.contains("gpfocus") ||
        el.querySelector(".gpfocus") !== null
      ) {
        return true;
      }
      if (
        latestSettings.triggerOnPointerHover &&
        (el.matches?.(":hover") ||
          (this.state.activeTarget?.element === el && rootEl?.matches?.(":hover")))
      ) {
        return true;
      }
      return false;
    };

    const markUserInteracted = () => {
      if (this.hasUserInteracted) return;
      this.hasUserInteracted = true;
      this.initialSuppressedEl = null;
      this.initialSuppressedAppId = null;
    };

    const activateCardTarget = (
      el: HTMLElement,
      appId: number,
      opts: { minHoverElapsed: boolean; openSession: boolean; preserveMute: boolean }
    ) => {
      const latestSettings = this.state.settings;
      const latestRoute = getCurrentPathname(spWin);
      if (
        !latestSettings.enabled ||
        isSideMenuOpen() ||
        !isPreviewAllowedOnRoute(latestRoute, latestSettings) ||
        hasBlockingModalOrMenu(spDoc) ||
        !isElementStillTargeted(el, latestSettings)
      ) {
        if (opts.minHoverElapsed) {
          diagnosticsStore.update({ lastState: "cancelled-before-show" });
        }
        return;
      }

      const rect = toRectBox(el.getBoundingClientRect());
      if (rect.width <= 0 || rect.height <= 0) {
        if (opts.minHoverElapsed) {
          diagnosticsStore.update({ lastState: "zero-rect" });
        }
        return;
      }

      if (this.state.activeTarget?.element === el) {
        updateViewport();
        this.setState({
          activeTarget: { ...this.state.activeTarget, rect },
          activeMinHoverElapsed:
            opts.minHoverElapsed || this.state.activeMinHoverElapsed,
          sessionOpen: opts.openSession || this.state.sessionOpen,
        });
        return;
      }

      const cardImgEl =
        typeof el.querySelector === "function" ? el.querySelector("img") : null;
      const cardImageUrl =
        cardImgEl?.getAttribute("src") || cardImgEl?.currentSrc || null;

      const target: CardTarget = { appId, element: el, rect, cardImageUrl };
      updateViewport();
      this.candidateEl = el;
      this.setState({
        activeTarget: target,
        focusedPrompt: null,
        sessionOpen: opts.openSession || this.state.sessionOpen,
        activeMinHoverElapsed: opts.minHoverElapsed,
        activeRevealed: opts.openSession ? true : false,
        activeTrailerMuted: opts.preserveMute ? this.state.activeTrailerMuted : null,
        activeMediaCycleIndex: 0,
      });
      diagnosticsStore.update({
        lastState: opts.minHoverElapsed ? "showing" : "prebuffering-trailer",
      });
      void this.loadPreviewForApp(appId);
    };

    const scheduleMatch = (match: FoundCardMatch | null) => {
      if (this.isTestPreview) return;

      const currentSettings = this.state.settings;
      const pathname = getCurrentPathname(spWin);
      const routeAllowed = isPreviewAllowedOnRoute(pathname, currentSettings);
      const sideMenu = isSideMenuOpen();
      const modalBlocking = hasBlockingModalOrMenu(spDoc);

      diagnosticsStore.update({
        route: pathname || "(root)",
        routeAllowed,
        sideMenuOpen: sideMenu,
      });

      if (sideMenu) {
        // Hide active preview while QAM/menu is open, preserving pre-menu diagnostics
        if (
          this.candidateEl !== null ||
          this.state.activeTarget !== null ||
          this.state.focusedPrompt !== null
        ) {
          this.clearHoverTimer();
          this.clearStickyTimers();
          this.candidateEl = null;
          this.currentFocusedMatch = null;
          this.setState({
            activeTarget: null,
            focusedPrompt: null,
            sessionOpen: false,
            activePreview: null,
            activeLocalOverview: null,
            activeHltb: null,
            activeAchievements: null,
            activeMinHoverElapsed: false,
            activeRevealed: false,
            activeTrailerMuted: null,
            activeMediaCycleIndex: 0,
            activeDockSide: null,
          });
        }
        return;
      }

      if (!currentSettings.enabled || !routeAllowed || modalBlocking) {
        const blockReason = !currentSettings.enabled
          ? "disabled"
          : !routeAllowed
          ? `blocked-route:${pathname}`
          : "blocked-modal";
        this.currentFocusedMatch = null;
        if (
          this.candidateEl !== null ||
          this.state.activeTarget !== null ||
          this.state.focusedPrompt !== null
        ) {
          this.dismissPreview(blockReason);
        } else {
          diagnosticsStore.update({ lastState: blockReason });
        }
        return;
      }

      if (!match) {
        this.currentFocusedMatch = null;
        if (this.state.sessionOpen && this.state.activeTarget !== null) {
          // Grace window so rapid row-scrolling or brief focus transitions don't kill a sticky session
          if (this.focusLossTimerId === null) {
            this.focusLossTimerId = window.setTimeout(() => {
              this.focusLossTimerId = null;
              const rechecked = resolveFocusedMatch();
              if (!rechecked) {
                this.dismissPreview("idle");
              } else {
                scheduleMatch(rechecked);
              }
            }, FOCUS_LOSS_GRACE_MS);
          }
          return;
        }
        if (
          this.candidateEl !== null ||
          this.state.activeTarget !== null ||
          this.state.focusedPrompt !== null
        ) {
          this.dismissPreview("idle");
        }
        return;
      }

      // Valid match found — cancel any pending focus-loss grace timer
      if (this.focusLossTimerId !== null) {
        window.clearTimeout(this.focusLossTimerId);
        this.focusLossTimerId = null;
      }

      this.currentFocusedMatch = match;
      const { element: el, appId } = match;
      const overview = getLocalAppOverview(appId);

      // Keep subtle prompt synced when session isn't open
      if (!this.state.sessionOpen) {
        const wantPrompt =
          currentSettings.showTriggerPrompt &&
          currentSettings.triggerMode !== "auto" &&
          currentSettings.toggleShortcut !== "none";
        const nextPrompt = wantPrompt
          ? { appId, title: overview?.displayName || null }
          : null;
        if (
          this.state.focusedPrompt?.appId !== nextPrompt?.appId ||
          this.state.focusedPrompt?.title !== nextPrompt?.title
        ) {
          this.setState({ focusedPrompt: nextPrompt });
        }
      }

      // If a sticky preview session is already open, transition smoothly in-place!
      if (this.state.sessionOpen) {
        if (this.state.activeTarget?.element === el) {
          // Keep anchor rect fresh (e.g. after scrolling a docked view)
          const nextRect = toRectBox(el.getBoundingClientRect());
          if (
            nextRect.width > 0 &&
            nextRect.height > 0 &&
            (Math.abs(nextRect.top - this.state.activeTarget.rect.top) > 4 ||
              Math.abs(nextRect.left - this.state.activeTarget.rect.left) > 4)
          ) {
            this.setState({
              activeTarget: { ...this.state.activeTarget, rect: nextRect },
            });
          }
          return;
        }

        if (this.candidateEl === el && this.stickySwitchTimerId !== null) {
          return;
        }

        this.clearHoverTimer();
        if (this.stickySwitchTimerId !== null) {
          window.clearTimeout(this.stickySwitchTimerId);
          this.stickySwitchTimerId = null;
        }
        this.candidateEl = el;
        diagnosticsStore.update({
          lastAppId: appId,
          lastTitle: overview?.displayName || null,
          lastState: "sticky-switching",
        });

        this.stickySwitchTimerId = window.setTimeout(() => {
          this.stickySwitchTimerId = null;
          activateCardTarget(el, appId, {
            minHoverElapsed: true,
            openSession: true,
            preserveMute: true,
          });
        }, STICKY_SWITCH_DEBOUNCE_MS);
        return;
      }

      // Manual-only trigger mode: wait for shortcut press (no auto-hover timer)
      if (currentSettings.triggerMode === "manual") {
        if (this.candidateEl !== el) {
          this.clearHoverTimer();
          this.candidateEl = el;
          diagnosticsStore.update({
            lastAppId: appId,
            lastTitle: overview?.displayName || null,
            lastState: "ready-for-shortcut",
          });
        }
        return;
      }

      // Auto or Hybrid mode: suppress automatic popup on the card already focused at startup
      if (!this.hasUserInteracted) {
        if (this.initialSuppressedAppId === null && this.initialSuppressedEl === null) {
          this.initialSuppressedEl = el;
          this.initialSuppressedAppId = appId;
          diagnosticsStore.update({ lastState: "suppressed-startup-card" });
          return;
        }
        if (el === this.initialSuppressedEl || appId === this.initialSuppressedAppId) {
          return;
        }
        markUserInteracted();
      }

      if (
        this.candidateEl === el &&
        (this.hoverTimerId !== null || this.state.activeTarget?.element === el)
      ) {
        return;
      }

      this.clearHoverTimer();
      this.setState({
        activeTarget: null,
        activePreview: null,
        activeLocalOverview: null,
        activeHltb: null,
        activeAchievements: null,
        activeMinHoverElapsed: false,
        activeRevealed: false,
      });
      this.candidateEl = el;

      diagnosticsStore.update({
        lastAppId: appId,
        lastTitle: overview?.displayName || null,
        lastState: "waiting-hover-delay",
      });

      const preloadDelay = computePreloadDelayMs(currentSettings.hoverDelayMs);
      if (preloadDelay !== null) {
        this.preloadTimerId = window.setTimeout(() => {
          this.preloadTimerId = null;
          const latestSettings = this.state.settings;
          if (
            !latestSettings.enabled ||
            isSideMenuOpen() ||
            !isElementStillTargeted(el, latestSettings)
          ) {
            return;
          }
          void this.preloadForApp(appId, overview);
        }, preloadDelay);
      }

      const prebufferDelay = computeVideoPrebufferDelayMs(
        currentSettings.hoverDelayMs,
        currentSettings.autoPlayTrailer && currentSettings.waitForTrailerReady
      );
      if (prebufferDelay !== null && prebufferDelay < currentSettings.hoverDelayMs) {
        this.stageTimerId = window.setTimeout(() => {
          this.stageTimerId = null;
          activateCardTarget(el, appId, {
            minHoverElapsed: false,
            openSession: false,
            preserveMute: false,
          });
        }, prebufferDelay);
      }

      this.hoverTimerId = window.setTimeout(() => {
        this.hoverTimerId = null;
        activateCardTarget(el, appId, {
          minHoverElapsed: true,
          openSession: true,
          preserveMute: false,
        });
      }, currentSettings.hoverDelayMs);
    };

    let rafId: number | null = null;
    const syncFocusWithRaf = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        scheduleMatch(resolveFocusedMatch());
      });
    };

    const navSubscriptions: Array<{ Unregister: () => void }> = [];
    try {
      const focusNav = getFocusNavController();
      const contexts = [
        focusNav?.GetActiveContext?.(),
        focusNav?.m_ActiveContext,
        focusNav?.m_LastActiveContext,
      ].filter(Boolean);
      const seen = new Set<unknown>();
      for (const ctx of contexts) {
        if (seen.has(ctx)) continue;
        seen.add(ctx);
        const sub = ctx?.FocusChangedCallbacks?.Register?.(() => {
          syncFocusWithRaf();
        });
        if (sub && typeof sub.Unregister === "function") {
          navSubscriptions.push(sub);
        }
      }
    } catch {
      // Fallback to DOM observers
    }

    const observer = new MutationObserver((mutations) => {
      let focusChanged = false;
      for (let i = 0; i < mutations.length; i += 1) {
        const m = mutations[i];
        const target = m.target as Node;
        if (rootEl && (target === rootEl || rootEl.contains(target))) {
          continue;
        }
        if (m.type === "attributes") {
          const el = target as Element;
          if (
            el.classList?.contains("gpfocus") ||
            el === this.candidateEl ||
            el === this.currentFocusedMatch?.element
          ) {
            focusChanged = true;
            break;
          }
        } else if (m.type === "childList") {
          focusChanged = true;
          break;
        }
      }
      if (focusChanged) {
        syncFocusWithRaf();
      }
    });

    observer.observe(spDoc.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class"],
    });

    const handleFocusIn = (evt: Event) => {
      const target = evt.target as Node | null;
      if (target && rootEl?.contains(target)) {
        return;
      }
      syncFocusWithRaf();
    };

    const handlePointerOver = (evt: Event) => {
      markUserInteracted();
      if (!this.state.settings.triggerOnPointerHover) return;
      const target = evt.target as Element | null;
      if (target && rootEl?.contains(target)) {
        return;
      }
      const match = findCardElementFromNode(target);
      if (match) {
        this.pointerHoverMatch = match;
        scheduleMatch(match);
      }
    };

    const handleUserPointerOrDirection = () => {
      markUserInteracted();
      syncFocusWithRaf();
    };

    const handlePointerOut = (evt: MouseEvent) => {
      if (!this.state.settings.triggerOnPointerHover || this.isTestPreview) return;
      const hoveredEl = this.pointerHoverMatch?.element || this.candidateEl;
      if (!hoveredEl) return;
      const related = evt.relatedTarget as Node | null;
      if (related && (hoveredEl.contains(related) || rootEl?.contains(related))) return;
      if (this.pointerHoverMatch?.element === hoveredEl) {
        this.pointerHoverMatch = null;
      }
      if (
        !this.state.sessionOpen &&
        !isElementStillTargeted(hoveredEl, {
          ...this.state.settings,
          triggerOnPointerHover: false,
        })
      ) {
        this.dismissPreview("idle");
      }
    };

    const handleGamepadButtonDown = (evt: Event) => {
      markUserInteracted();
      if (!this.state.settings.enabled || isSideMenuOpen()) {
        return;
      }
      const detail = (evt as CustomEvent<{ button?: number }>).detail;
      const buttonCode = detail?.button;
      if (typeof buttonCode !== "number") return;

      const s = this.state.settings;

      // 1. Toggle Preview Shortcut (e.g. R3): opens instantly or closes active preview
      const toggleCode = getShortcutButtonCode(s.toggleShortcut);
      if (toggleCode !== null && buttonCode === toggleCode) {
        if (this.state.activeTarget !== null || this.state.sessionOpen) {
          evt.preventDefault();
          evt.stopPropagation();
          this.dismissPreview("user-toggled-off", true);
          return;
        }
        const pathname = getCurrentPathname(spWin);
        if (
          isPreviewAllowedOnRoute(pathname, s) &&
          !hasBlockingModalOrMenu(spDoc)
        ) {
          const match = this.currentFocusedMatch || resolveFocusedMatch();
          if (match) {
            evt.preventDefault();
            evt.stopPropagation();
            this.clearHoverTimer();
            this.clearStickyTimers();
            activateCardTarget(match.element, match.appId, {
              minHoverElapsed: true,
              openSession: true,
              preserveMute: false,
            });
            return;
          }
        }
      }

      // Actions below only apply while the preview card is visibly revealed
      if (this.state.activeTarget === null || !this.state.activeRevealed) {
        return;
      }

      // 2. Media Cycle Shortcut (e.g. L3): skip to next trailer or screenshot slideshow
      const cycleCode = getShortcutButtonCode(s.mediaCycleShortcut);
      if (
        cycleCode !== null &&
        cycleCode !== toggleCode &&
        buttonCode === cycleCode
      ) {
        evt.preventDefault();
        evt.stopPropagation();
        this.cycleActiveMedia();
        return;
      }

      // 3. Mute Toggle Shortcut (e.g. Y)
      if (s.autoPlayTrailer) {
        const muteCode = getShortcutButtonCode(s.muteShortcut);
        if (
          muteCode !== null &&
          muteCode !== toggleCode &&
          muteCode !== cycleCode &&
          buttonCode === muteCode
        ) {
          evt.preventDefault();
          evt.stopPropagation();
          this.toggleActiveTrailerMute();
        }
      }
    };

    const handleScrollDismiss = () => {
      markUserInteracted();
      if (this.isTestPreview) return;
      this.pointerHoverMatch = null;
      // In split or docked mode, keep the sticky preview open while the library grid scrolls!
      if (isStickyPanelPosition(this.state.settings.cardPosition) && this.state.sessionOpen) {
        syncFocusWithRaf();
        return;
      }
      if (this.state.activeTarget !== null || this.hoverTimerId !== null) {
        this.dismissPreview("dismissed-scroll", true);
      }
    };

    const handleKeyDownDismiss = (evt: KeyboardEvent) => {
      markUserInteracted();
      if (this.isTestPreview) return;
      if (evt.key === "Escape" && this.state.activeTarget !== null) {
        this.dismissPreview("dismissed-input", true);
        return;
      }
      if (
        evt.key === "ArrowUp" ||
        evt.key === "ArrowDown" ||
        evt.key === "ArrowLeft" ||
        evt.key === "ArrowRight"
      ) {
        syncFocusWithRaf();
        return;
      }
      if (this.state.activeTarget !== null && !isStickyPanelPosition(this.state.settings.cardPosition)) {
        this.dismissPreview("dismissed-input", true);
      }
    };

    const handleBlurDismiss = () => {
      if (this.isTestPreview) return;
      if (isSideMenuOpen()) {
        this.clearHoverTimer();
        this.clearStickyTimers();
        this.candidateEl = null;
        this.setState({
          activeTarget: null,
          focusedPrompt: null,
          sessionOpen: false,
          activePreview: null,
          activeLocalOverview: null,
          activeHltb: null,
          activeAchievements: null,
          activeMinHoverElapsed: false,
          activeRevealed: false,
          activeTrailerMuted: null,
          activeMediaCycleIndex: 0,
          activeDockSide: null,
        });
        return;
      }
      this.dismissPreview("window-blur");
    };

    spDoc.addEventListener("focusin", handleFocusIn, true);
    spDoc.addEventListener("pointerover", handlePointerOver, true);
    spDoc.addEventListener("pointerdown", handleUserPointerOrDirection, true);
    spDoc.addEventListener("mousedown", handleUserPointerOrDirection, true);
    spDoc.addEventListener("pointerout", handlePointerOut as EventListener, true);
    spDoc.addEventListener("scroll", handleScrollDismiss, true);
    spDoc.addEventListener("wheel", handleScrollDismiss, {
      passive: true,
      capture: true,
    });
    spDoc.addEventListener("keydown", handleKeyDownDismiss as EventListener, true);
    spWin.addEventListener("vgp_onbuttondown", handleGamepadButtonDown, true);
    spWin.addEventListener("vgp_ondirection", handleUserPointerOrDirection, true);
    spWin.addEventListener("blur", handleBlurDismiss);
    spWin.addEventListener("resize", updateViewport);

    const watchdogId = window.setInterval(() => {
      if (this.isTestPreview || !this.state.settings.enabled) return;

      const sideMenu = isSideMenuOpen();
      const pathname = getCurrentPathname(spWin);
      const routeAllowed = isPreviewAllowedOnRoute(pathname, this.state.settings);
      diagnosticsStore.update({
        route: pathname || "(root)",
        routeAllowed,
        sideMenuOpen: sideMenu,
      });

      if (sideMenu) {
        if (this.state.activeTarget || this.state.focusedPrompt) {
          this.clearHoverTimer();
          this.clearStickyTimers();
          this.candidateEl = null;
          this.setState({
            activeTarget: null,
            focusedPrompt: null,
            sessionOpen: false,
            activePreview: null,
            activeLocalOverview: null,
            activeHltb: null,
            activeAchievements: null,
            activeMinHoverElapsed: false,
            activeRevealed: false,
            activeTrailerMuted: null,
            activeMediaCycleIndex: 0,
            activeDockSide: null,
          });
        }
        return;
      }

      if (!routeAllowed) {
        if (this.state.activeTarget || this.state.focusedPrompt) {
          this.dismissPreview(`blocked-route:${pathname}`);
        }
        return;
      }

      const current = this.state.activeTarget;
      const stickyPanel = isStickyPanelPosition(this.state.settings.cardPosition);
      if (current) {
        if (hasBlockingModalOrMenu(spDoc)) {
          this.dismissPreview("watchdog-dismiss");
          return;
        }
        if (!current.element.isConnected) {
          const nextMatch = resolveFocusedMatch();
          if (stickyPanel && nextMatch) {
            scheduleMatch(nextMatch);
          } else {
            this.dismissPreview("watchdog-dismiss");
          }
          return;
        }

        const nextRect = current.element.getBoundingClientRect();
        const moved =
          Math.abs(nextRect.left - current.rect.left) > 12 ||
          Math.abs(nextRect.top - current.rect.top) > 12;
        if (moved) {
          if (stickyPanel) {
            this.setState({
              activeTarget: { ...current, rect: toRectBox(nextRect) },
            });
          } else {
            this.dismissPreview("card-moved", true);
            return;
          }
        }

        // Catch focus changes that bypassed DOM events
        const focusedMatch = resolveFocusedMatch();
        if (focusedMatch && focusedMatch.element !== current.element) {
          scheduleMatch(focusedMatch);
        }
      } else {
        const focusedMatch = resolveFocusedMatch();
        if (focusedMatch && focusedMatch.element !== this.candidateEl) {
          scheduleMatch(focusedMatch);
        } else if (!focusedMatch) {
          if (this.state.focusedPrompt !== null) {
            this.setState({ focusedPrompt: null });
          }
          const targetEl =
            (spDoc.activeElement && spDoc.activeElement !== spDoc.body
              ? spDoc.activeElement
              : null) || getFocusedGamepadElement();
          if (
            targetEl &&
            isLikelyLibraryCardElement(targetEl) &&
            !extractAppIdFromCard(targetEl)
          ) {
            diagnosticsStore.update({ lastState: "card-found-no-appid" });
          }
        }
      }
    }, 450);

    syncFocusWithRaf();

    this.spCleanup = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.clearInterval(watchdogId);
      for (const sub of navSubscriptions) {
        try {
          sub.Unregister();
        } catch {
          // Ignore
        }
      }
      observer.disconnect();
      spDoc.removeEventListener("focusin", handleFocusIn, true);
      spDoc.removeEventListener("pointerover", handlePointerOver, true);
      spDoc.removeEventListener("pointerdown", handleUserPointerOrDirection, true);
      spDoc.removeEventListener("mousedown", handleUserPointerOrDirection, true);
      spDoc.removeEventListener("pointerout", handlePointerOut as EventListener, true);
      spDoc.removeEventListener("scroll", handleScrollDismiss, true);
      spDoc.removeEventListener("wheel", handleScrollDismiss, true);
      spDoc.removeEventListener("keydown", handleKeyDownDismiss as EventListener, true);
      spWin.removeEventListener("vgp_onbuttondown", handleGamepadButtonDown, true);
      spWin.removeEventListener("vgp_ondirection", handleUserPointerOrDirection, true);
      spWin.removeEventListener("blur", handleBlurDismiss);
      spWin.removeEventListener("resize", updateViewport);
      this.clearSplitHost();
      this.clearSplitHeader();
      spDoc.documentElement?.classList.remove(SPLIT_ACTIVE_CLASS);
      spDoc.documentElement?.style.removeProperty(SPLIT_WIDTH_CSS_VAR);
      this.splitWasActive = false;
      diagnosticsStore.update({ splitHost: "none" });
      styleEl?.remove();
      rootEl?.remove();
    };
  }

  /**
   * Close QAM and display a 6-second test preview using real backend data.
   */
  triggerTestPreview(): void {
    const spWin = this.spWin || resolveSPWindow();
    if (!spWin || !spWin.document?.body) {
      diagnosticsStore.update({ lastState: "test-failed-no-sp" });
      return;
    }

    if (this.state.portalContainer === null) {
      this.attachToSPWindow(spWin);
    }

    closeSideMenusSafe();
    this.clearHoverTimer();
    this.clearStickyTimers();
    this.clearTestTimer();

    const vw = spWin.innerWidth || 1280;
    const vh = spWin.innerHeight || 800;
    const testAppId = diagnosticsStore.getSnapshot().lastAppId || 413150;
    const anchorRect: RectBox = {
      left: Math.round((vw - 180) / 2),
      top: Math.round(vh * 0.2),
      width: 180,
      height: 240,
      right: Math.round((vw + 180) / 2),
      bottom: Math.round(vh * 0.2 + 240),
    };

    this.isTestPreview = true;
    this.setState({
      viewport: { width: vw, height: vh },
      focusedPrompt: null,
      sessionOpen: true,
      activeTarget: {
        appId: testAppId,
        element: spWin.document.body,
        rect: anchorRect,
      },
      activeMinHoverElapsed: true,
      activeRevealed: false,
      activeMediaCycleIndex: 0,
      activeDockSide: null,
    });
    void this.loadPreviewForApp(testAppId);

    this.testTimerId = window.setTimeout(() => {
      this.dismissPreview("test-finished");
    }, 6000);
  }
}

export const previewController = new PreviewController();
