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
import { clampSplitWidth } from "./utils/positioning";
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
  isSideMenuOpen,
  resolveSPWindow,
} from "./utils/steamClient";
import { isPreviewAllowedOnRoute } from "./utils/previewRoute";
import { getShortcutButtonCode } from "./utils/reviewHelpers";
import { AsyncLruCache } from "./utils/memoryCache";
import { getFocusNavController } from "@decky/ui";

const MAX_MEMORY_CACHE = 80;
const ACHIEVEMENT_CACHE_TTL_MS = 2 * 60 * 1000;
const ACHIEVEMENT_NULL_RETRY_TTL_MS = 15 * 1000;
const STICKY_SWITCH_DEBOUNCE_MS = 180;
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
  activeTrailerMuted: boolean | null;
  activeMediaCycleIndex: number;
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
  private sessionPath = "";
  private state: PreviewOverlayState = {
    portalContainer: null,
    activeTarget: null,
    focusedPrompt: null,
    sessionOpen: false,
    activePreview: null,
    activeLocalOverview: null,
    activeHltb: null,
    activeAchievements: null,
    activeTrailerMuted: null,
    activeMediaCycleIndex: 0,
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

  private stickySwitchTimerId: number | null = null;
  private testTimerId: number | null = null;
  private spPollTimerId: number | null = null;
  private fallbackTimerId: number | null = null;
  private candidateEl: HTMLElement | null = null;
  private currentFocusedMatch: FoundCardMatch | null = null;
  private openFocusedTestCard: (() => boolean) | null = null;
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
    if (patch.sessionOpen === false) this.sessionPath = "";
    this.state = { ...this.state, ...patch };
    if ("activeTarget" in patch || "focusedPrompt" in patch ||
        "viewport" in patch || "settings" in patch || "portalContainer" in patch) {
      this.syncSplitLayout();
    }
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
        this.state.activeTarget !== null
    );

    const needsChromeMetrics = Boolean(
      this.started &&
        this.state.settings.enabled &&
        (shouldBeSplit || this.state.focusedPrompt !== null)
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

    const clampedWidth = clampSplitWidth(this.state.settings.splitWidth, vw);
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
    this.setState({
      portalContainer: null,
      activeTarget: null,
      focusedPrompt: null,
      sessionOpen: false,
      activePreview: null,
      activeLocalOverview: null,
      activeHltb: null,
      activeAchievements: null,
      activeTrailerMuted: null,
      activeMediaCycleIndex: 0,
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

  private clearStickyTimers(): void {
    if (this.stickySwitchTimerId !== null) {
      window.clearTimeout(this.stickySwitchTimerId);
      this.stickySwitchTimerId = null;
    }
  }

  private clearTestTimer(): void {
    if (this.testTimerId !== null) {
      window.clearTimeout(this.testTimerId);
      this.testTimerId = null;
    }
  }

  private dismissPreview(reason = "idle", preservePrompt = false): void {
    this.clearStickyTimers();
    this.clearTestTimer();
    this.candidateEl = null;

    const nextPrompt =
      preservePrompt &&
      this.state.settings.showTriggerPrompt &&
      this.currentFocusedMatch
        ? {
            appId: this.currentFocusedMatch.appId,
            title:
              getLocalAppOverview(this.currentFocusedMatch.appId)?.displayName ||
              null,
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
      activeTrailerMuted: null,
      activeMediaCycleIndex: 0,
    });
    diagnosticsStore.update({ lastState: reason });
  }

  clearMemoryCache(): void {
    this.memoryCache.clear();
    this.hltbCache.clear();
    this.achievementCache.clear();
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
      // HLTB lookup is a non-blocking enhancement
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
      const activeEl = spDoc.activeElement;
      if (activeEl && activeEl !== spDoc.body) {
        if (rootEl?.contains(activeEl) && this.state.activeTarget) {
          return {
            element: this.state.activeTarget.element,
            appId: this.state.activeTarget.appId,
          };
        }
        diagnosticsStore.update({ focusedSummary: summarizeElement(activeEl) });
        if (activeEl.closest('[role="tab"], [role="tablist"]')) return null;
        const fromActive = findCardElementFromNode(activeEl);
        if (fromActive) return fromActive;
      }

      const navEl = getFocusedGamepadElement();
      if (navEl) {
        if (!activeEl || activeEl === spDoc.body) {
          diagnosticsStore.update({ focusedSummary: summarizeElement(navEl) });
        }
        if (navEl.closest('[role="tab"], [role="tablist"]')) return null;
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

    const isElementStillFocused = (el: HTMLElement): boolean => {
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
      return false;
    };

    const dismissOnPageChange = (pathname: string): boolean => {
      if (!this.state.sessionOpen || !pathname) return false;
      if (this.sessionPath === pathname) return false;
      this.currentFocusedMatch = null;
      this.dismissPreview("page-changed");
      return true;
    };

    const activateCardTarget = (
      el: HTMLElement,
      appId: number,
      opts: { preserveMute: boolean }
    ) => {
      const latestSettings = this.state.settings;
      const latestRoute = getCurrentPathname(spWin);
      if (dismissOnPageChange(latestRoute)) return;
      if (
        !latestSettings.enabled ||
        isSideMenuOpen() ||
        !isPreviewAllowedOnRoute(latestRoute, latestSettings) ||
        hasBlockingModalOrMenu(spDoc) ||
        !isElementStillFocused(el)
      ) {
        diagnosticsStore.update({ lastState: "cancelled-before-show" });
        return;
      }

      const rect = toRectBox(el.getBoundingClientRect());
      if (rect.width <= 0 || rect.height <= 0) {
        diagnosticsStore.update({ lastState: "zero-rect" });
        return;
      }

      if (!this.state.sessionOpen) this.sessionPath = latestRoute;
      if (this.state.activeTarget?.element === el && this.state.activeTarget.appId === appId) {
        updateViewport();
        this.setState({
          activeTarget: { ...this.state.activeTarget, rect },
          sessionOpen: true,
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
        sessionOpen: true,
        activeTrailerMuted: opts.preserveMute ? this.state.activeTrailerMuted : null,
        activeMediaCycleIndex: 0,
      });
      void this.loadPreviewForApp(appId);
    };

    this.openFocusedTestCard = () => {
      if (isSideMenuOpen() || hasBlockingModalOrMenu(spDoc)) return false;
      const match = resolveFocusedMatch();
      if (!match) return false;
      activateCardTarget(match.element, match.appId, { preserveMute: false });
      return this.state.activeTarget?.element === match.element;
    };

    const scheduleMatch = (match: FoundCardMatch | null) => {

      const currentSettings = this.state.settings;
      const pathname = getCurrentPathname(spWin);
      if (dismissOnPageChange(pathname)) return;
      const routeAllowed = isPreviewAllowedOnRoute(pathname, currentSettings);
      const sideMenu = isSideMenuOpen();
      const modalBlocking = hasBlockingModalOrMenu(spDoc);

      diagnosticsStore.update({
        route: pathname || "(root)",
        routeAllowed,
        sideMenuOpen: sideMenu,
      });

      if (sideMenu) {
        if (
          this.candidateEl !== null ||
          this.state.activeTarget !== null ||
          this.state.focusedPrompt !== null
        ) {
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
            activeTrailerMuted: null,
            activeMediaCycleIndex: 0,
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
        if (this.state.sessionOpen) {
          this.clearStickyTimers();
          this.candidateEl = null;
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

      this.currentFocusedMatch = match;
      const { element: el, appId } = match;
      const overview = getLocalAppOverview(appId);

      // Keep footer shortcut prompt synced when inspector is closed
      if (!this.state.sessionOpen) {
        const nextPrompt = currentSettings.showTriggerPrompt
          ? { appId, title: overview?.displayName || null }
          : null;
        if (
          this.state.focusedPrompt?.appId !== nextPrompt?.appId ||
          this.state.focusedPrompt?.title !== nextPrompt?.title
        ) {
          this.setState({ focusedPrompt: nextPrompt });
        }
        if (this.candidateEl !== el) {
          this.candidateEl = el;
          diagnosticsStore.update({
            lastAppId: appId,
            lastTitle: overview?.displayName || null,
            lastState: "ready-for-shortcut",
          });
        }
        return;
      }

      // Inspector is open: update in-place smoothly as focus moves across game cards
      if (this.state.activeTarget?.element === el && this.state.activeTarget.appId === appId) {
        this.clearStickyTimers();
        this.candidateEl = el;
        return;
      }
      if (this.candidateEl === el && this.stickySwitchTimerId !== null) {
        return;
      }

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
        const focused = resolveFocusedMatch();
        if (focused?.element === el && focused.appId === appId) {
          activateCardTarget(el, appId, { preserveMute: true });
        } else {
          scheduleMatch(focused);
        }
      }, STICKY_SWITCH_DEBOUNCE_MS);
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

    const handleGamepadButtonDown = (evt: Event) => {
      if (!this.state.settings.enabled || isSideMenuOpen()) {
        return;
      }
      const detail = (evt as CustomEvent<{ button?: number }>).detail;
      const buttonCode = detail?.button;
      if (typeof buttonCode !== "number") return;

      const s = this.state.settings;

      // 1. Toggle Inspector Shortcut (e.g. R3): opens instantly or closes active inspector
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
          const match = resolveFocusedMatch();
          if (match) {
            evt.preventDefault();
            evt.stopPropagation();
            this.clearStickyTimers();
            activateCardTarget(match.element, match.appId, {
              preserveMute: false,
            });
            return;
          }
        }
      }

      if (this.state.activeTarget === null) {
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

    const handleScroll = () => {
      if (this.state.sessionOpen) {
        syncFocusWithRaf();
      }
    };

    const handleKeyDown = (evt: KeyboardEvent) => {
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
      }
    };

    const handleBlur = () => {
      if (isSideMenuOpen()) {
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
          activeTrailerMuted: null,
          activeMediaCycleIndex: 0,
        });
        return;
      }
      this.dismissPreview("window-blur");
    };

    spDoc.addEventListener("focusin", handleFocusIn, true);
    spDoc.addEventListener("scroll", handleScroll, true);
    spDoc.addEventListener("wheel", handleScroll, { passive: true, capture: true });
    spDoc.addEventListener("keydown", handleKeyDown as EventListener, true);
    spWin.addEventListener("vgp_onbuttondown", handleGamepadButtonDown, true);
    spWin.addEventListener("vgp_ondirection", syncFocusWithRaf, true);
    spWin.addEventListener("blur", handleBlur);
    spWin.addEventListener("resize", updateViewport);

    const watchdogId = window.setInterval(() => {
      if (!this.state.settings.enabled) return;

      const sideMenu = isSideMenuOpen();
      const pathname = getCurrentPathname(spWin);
      if (dismissOnPageChange(pathname)) return;
      const routeAllowed = isPreviewAllowedOnRoute(pathname, this.state.settings);
      diagnosticsStore.update({
        route: pathname || "(root)",
        routeAllowed,
        sideMenuOpen: sideMenu,
      });

      if (sideMenu) {
        if (this.state.activeTarget || this.state.focusedPrompt) {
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
            activeTrailerMuted: null,
            activeMediaCycleIndex: 0,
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
      if (current) {
        if (hasBlockingModalOrMenu(spDoc)) {
          this.dismissPreview("blocked-modal");
          return;
        }
        const focusedMatch = resolveFocusedMatch();
        if (focusedMatch
          ? focusedMatch.element !== current.element || focusedMatch.appId !== current.appId
          : this.currentFocusedMatch !== null) {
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
      this.openFocusedTestCard = null;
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
      spDoc.removeEventListener("scroll", handleScroll, true);
      spDoc.removeEventListener("wheel", handleScroll, true);
      spDoc.removeEventListener("keydown", handleKeyDown as EventListener, true);
      spWin.removeEventListener("vgp_onbuttondown", handleGamepadButtonDown, true);
      spWin.removeEventListener("vgp_ondirection", syncFocusWithRaf, true);
      spWin.removeEventListener("blur", handleBlur);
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

    const page = getCurrentPathname(spWin);
    if (!isPreviewAllowedOnRoute(page, this.state.settings)) return;

    closeSideMenusSafe();
    this.clearTestTimer();
    // Steam restores card focus asynchronously after closing Quick Access.
    const deadline = Date.now() + 1000;
    const tryOpen = () => {
      this.testTimerId = null;
      if (getCurrentPathname(spWin) !== page ||
          !isPreviewAllowedOnRoute(page, this.state.settings)) return;
      if (this.openFocusedTestCard?.()) {
        this.testTimerId = window.setTimeout(() => this.dismissPreview("test-finished"), 6000);
      } else if (Date.now() < deadline) {
        this.testTimerId = window.setTimeout(tryOpen, 100);
      }
    };
    tryOpen();
  }
}

export const previewController = new PreviewController();
