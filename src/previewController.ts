import { fetchCacheStats, fetchGamePreview, fetchHltbTime } from "./api";
import { diagnosticsStore } from "./diagnosticsStore";
import { settingsStore } from "./settingsStore";
import {
  PREVIEW_STYLES,
  PREVIEW_STYLE_ELEMENT_ID,
} from "./styles/previewStyles";
import {
  DEFAULT_SETTINGS,
  type AchievementProgress,
  type CardTarget,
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
  closeSideMenusSafe,
  fetchAppAchievements,
  getCurrentPathname,
  getFocusedGamepadElement,
  getLocalAppOverview,
  hasBlockingModalOrMenu,
  isPreviewAllowedOnRoute,
  isSideMenuOpen,
  launchOrInstallApp,
  resolveSPWindow,
} from "./utils/steamClient";
import {
  computePreloadDelayMs,
  computeVideoPrebufferDelayMs,
  getActionShortcutButtonCode,
  getMuteShortcutButtonCode,
} from "./utils/reviewHelpers";
import { getFocusNavController } from "@decky/ui";

const MAX_MEMORY_CACHE = 80;
const PORTAL_ROOT_ID = "decky-library-preview-root";

export interface PreviewOverlayState {
  portalContainer: HTMLElement | null;
  activeTarget: CardTarget | null;
  activePreview: GamePreviewData | null;
  activeLocalOverview: LocalAppOverview | null;
  activeHltb: HltbData | null;
  activeAchievements: AchievementProgress | null;
  activeMinHoverElapsed: boolean;
  activeRevealed: boolean;
  activeTrailerMuted: boolean | null;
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
    activePreview: null,
    activeLocalOverview: null,
    activeHltb: null,
    activeAchievements: null,
    activeMinHoverElapsed: false,
    activeRevealed: false,
    activeTrailerMuted: null,
    viewport: { width: 1280, height: 800 },
    settings: { ...DEFAULT_SETTINGS },
  };

  private listeners: Set<OverlayListener> = new Set();
  private memoryCache: Map<number, GamePreviewData> = new Map();
  private hltbCache: Map<string, HltbData> = new Map();
  private achievementCache: Map<number, AchievementProgress | null> = new Map();
  private inflightPreview: Map<number, Promise<GamePreviewData>> = new Map();
  private inflightHltb: Map<string, Promise<HltbData>> = new Map();
  private inflightAchievements: Map<number, Promise<AchievementProgress | null>> = new Map();
  private preloadedImages: Set<string> = new Set();
  private hoverTimerId: number | null = null;
  private stageTimerId: number | null = null;
  private preloadTimerId: number | null = null;
  private testTimerId: number | null = null;
  private spPollTimerId: number | null = null;
  private fallbackTimerId: number | null = null;
  private candidateEl: HTMLElement | null = null;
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
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch (err) {
        diagnosticsStore.update({ lastError: String(err) });
      }
    }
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
    this.isTestPreview = false;
    this.hasUserInteracted = false;
    this.initialSuppressedEl = null;
    this.initialSuppressedAppId = null;
    this.setState({
      portalContainer: null,
      activeTarget: null,
      activePreview: null,
      activeLocalOverview: null,
      activeHltb: null,
      activeAchievements: null,
      activeMinHoverElapsed: false,
      activeRevealed: false,
      activeTrailerMuted: null,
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

  setCardRevealed(appId: number, revealed: boolean): void {
    if (this.state.activeTarget?.appId !== appId) return;
    if (this.state.activeRevealed !== revealed) {
      this.setState({ activeRevealed: revealed });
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

  private clearTestTimer(): void {
    if (this.testTimerId !== null) {
      window.clearTimeout(this.testTimerId);
      this.testTimerId = null;
    }
  }

  private dismissPreview(reason = "idle"): void {
    this.clearHoverTimer();
    this.clearTestTimer();
    this.isTestPreview = false;
    this.candidateEl = null;
    this.setState({
      activeTarget: null,
      activePreview: null,
      activeLocalOverview: null,
      activeHltb: null,
      activeAchievements: null,
      activeMinHoverElapsed: false,
      activeRevealed: false,
      activeTrailerMuted: null,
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

  private fetchPreviewCached(appId: number): Promise<GamePreviewData> {
    const cached = this.memoryCache.get(appId);
    if (cached) {
      this.memoryCache.delete(appId);
      this.memoryCache.set(appId, cached);
      return Promise.resolve(cached);
    }

    const existing = this.inflightPreview.get(appId);
    if (existing) return existing;

    const promise = fetchGamePreview(appId)
      .then((result) => {
        if (result.status === "ok" || result.status === "not_found") {
          if (this.memoryCache.size >= MAX_MEMORY_CACHE) {
            const oldestKey = this.memoryCache.keys().next().value;
            if (oldestKey !== undefined) {
              this.memoryCache.delete(oldestKey);
            }
          }
          this.memoryCache.set(appId, result);
        }
        return result;
      })
      .finally(() => {
        if (this.inflightPreview.get(appId) === promise) {
          this.inflightPreview.delete(appId);
        }
      });

    this.inflightPreview.set(appId, promise);
    return promise;
  }

  private fetchHltbCached(appId: number, gameName: string): Promise<HltbData> {
    const cacheKey = `${appId}:${gameName.trim().toLowerCase()}`;
    const cached = this.hltbCache.get(cacheKey);
    if (cached) {
      this.hltbCache.delete(cacheKey);
      this.hltbCache.set(cacheKey, cached);
      return Promise.resolve(cached);
    }

    const existing = this.inflightHltb.get(cacheKey);
    if (existing) return existing;

    const promise = fetchHltbTime(appId, gameName)
      .then((result) => {
        if (result.status === "ok" || result.status === "not_found") {
          if (this.hltbCache.size >= MAX_MEMORY_CACHE) {
            const oldestKey = this.hltbCache.keys().next().value;
            if (oldestKey !== undefined) {
              this.hltbCache.delete(oldestKey);
            }
          }
          this.hltbCache.set(cacheKey, result);
        }
        return result;
      })
      .finally(() => {
        if (this.inflightHltb.get(cacheKey) === promise) {
          this.inflightHltb.delete(cacheKey);
        }
      });

    this.inflightHltb.set(cacheKey, promise);
    return promise;
  }

  private fetchAchievementsCached(
    appId: number
  ): Promise<AchievementProgress | null> {
    if (this.achievementCache.has(appId)) {
      const cached = this.achievementCache.get(appId) ?? null;
      this.achievementCache.delete(appId);
      this.achievementCache.set(appId, cached);
      return Promise.resolve(cached);
    }

    const existing = this.inflightAchievements.get(appId);
    if (existing) return existing;

    const promise = fetchAppAchievements(appId)
      .then((result) => {
        if (this.achievementCache.size >= MAX_MEMORY_CACHE) {
          const oldestKey = this.achievementCache.keys().next().value;
          if (oldestKey !== undefined) {
            this.achievementCache.delete(oldestKey);
          }
        }
        this.achievementCache.set(appId, result);
        return result;
      })
      .finally(() => {
        if (this.inflightAchievements.get(appId) === promise) {
          this.inflightAchievements.delete(appId);
        }
      });

    this.inflightAchievements.set(appId, promise);
    return promise;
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
          trailer: null,
          screenshots: [],
          cached: false,
        },
      });
      return;
    }

    const cached = this.memoryCache.get(appId);
    if (cached) {
      this.memoryCache.delete(appId);
      this.memoryCache.set(appId, cached);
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
        trailer: null,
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
            trailer: null,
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

    let styleEl = spDoc.getElementById(
      PREVIEW_STYLE_ELEMENT_ID
    ) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = spDoc.createElement("style");
      styleEl.id = PREVIEW_STYLE_ELEMENT_ID;
      styleEl.textContent = PREVIEW_STYLES;
      spDoc.head.appendChild(styleEl);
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
        // Hide active preview while QAM/menu is open, but preserve diagnostics from before it opened
        if (this.candidateEl !== null || this.state.activeTarget !== null) {
          this.clearHoverTimer();
          this.candidateEl = null;
          this.setState({
            activeTarget: null,
            activePreview: null,
            activeLocalOverview: null,
            activeHltb: null,
            activeAchievements: null,
            activeMinHoverElapsed: false,
            activeRevealed: false,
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
        if (this.candidateEl !== null || this.state.activeTarget !== null) {
          this.dismissPreview(blockReason);
        } else {
          diagnosticsStore.update({ lastState: blockReason });
        }
        return;
      }

      if (!this.hasUserInteracted) {
        if (!match) return;
        if (this.initialSuppressedAppId === null && this.initialSuppressedEl === null) {
          this.initialSuppressedEl = match.element;
          this.initialSuppressedAppId = match.appId;
          diagnosticsStore.update({ lastState: "suppressed-startup-card" });
          return;
        }
        if (
          match.element === this.initialSuppressedEl ||
          match.appId === this.initialSuppressedAppId
        ) {
          return;
        }
        markUserInteracted();
      }

      if (!match) {
        if (this.candidateEl !== null || this.state.activeTarget !== null) {
          this.dismissPreview("idle");
        }
        return;
      }

      const { element: el, appId } = match;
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

      const overview = getLocalAppOverview(appId);
      diagnosticsStore.update({
        lastAppId: appId,
        lastTitle: overview?.displayName || null,
        lastState: "waiting-hover-delay",
      });

      const mountTarget = (minHoverElapsed: boolean) => {
        const latestSettings = this.state.settings;
        const latestRoute = getCurrentPathname(spWin);
        if (
          !latestSettings.enabled ||
          isSideMenuOpen() ||
          !isPreviewAllowedOnRoute(latestRoute, latestSettings) ||
          hasBlockingModalOrMenu(spDoc) ||
          !isElementStillTargeted(el, latestSettings)
        ) {
          if (minHoverElapsed) {
            diagnosticsStore.update({ lastState: "cancelled-before-show" });
          }
          return;
        }

        const rect = toRectBox(el.getBoundingClientRect());
        if (rect.width <= 0 || rect.height <= 0) {
          if (minHoverElapsed) {
            diagnosticsStore.update({ lastState: "zero-rect" });
          }
          return;
        }

        if (this.state.activeTarget?.element === el) {
          updateViewport();
          this.setState({
            activeTarget: { ...this.state.activeTarget, rect },
            activeMinHoverElapsed: minHoverElapsed || this.state.activeMinHoverElapsed,
          });
          return;
        }

        const cardImgEl =
          typeof el.querySelector === "function" ? el.querySelector("img") : null;
        const cardImageUrl =
          cardImgEl?.getAttribute("src") || cardImgEl?.currentSrc || null;

        const target: CardTarget = { appId, element: el, rect, cardImageUrl };
        updateViewport();
        this.setState({
          activeTarget: target,
          activeMinHoverElapsed: minHoverElapsed,
          activeRevealed: false,
          activeTrailerMuted: null,
        });
        diagnosticsStore.update({
          lastState: minHoverElapsed ? "buffering-trailer" : "prebuffering-trailer",
        });
        void this.loadPreviewForApp(appId);
      };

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
          mountTarget(false);
        }, prebufferDelay);
      }

      this.hoverTimerId = window.setTimeout(() => {
        this.hoverTimerId = null;
        mountTarget(true);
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
        if (m.type === "attributes") {
          const target = m.target as Element;
          if (
            target.classList?.contains("gpfocus") ||
            target === this.candidateEl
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
      if (!isElementStillTargeted(hoveredEl, { ...this.state.settings, triggerOnPointerHover: false })) {
        this.dismissPreview("idle");
      }
    };

    const handleGamepadButtonDown = (evt: Event) => {
      markUserInteracted();
      if (
        this.state.activeTarget === null ||
        !this.state.activeRevealed ||
        isSideMenuOpen()
      ) {
        return;
      }
      const detail = (evt as CustomEvent<{ button?: number }>).detail;
      const buttonCode = detail?.button;
      if (typeof buttonCode !== "number") return;

      if (this.state.settings.showActionButton) {
        const actionCode = getActionShortcutButtonCode(
          this.state.settings.actionShortcut
        );
        if (actionCode !== null && buttonCode === actionCode) {
          evt.preventDefault();
          evt.stopPropagation();
          this.triggerPrimaryAction();
          return;
        }
      }

      if (this.state.settings.autoPlayTrailer) {
        const muteCode = getMuteShortcutButtonCode(
          this.state.settings.muteShortcut
        );
        if (muteCode !== null && buttonCode === muteCode) {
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
      if (this.state.activeTarget !== null || this.hoverTimerId !== null) {
        this.dismissPreview("dismissed-scroll");
      }
    };

    const handleKeyDownDismiss = () => {
      markUserInteracted();
      if (this.isTestPreview) return;
      if (this.state.activeTarget !== null) {
        this.dismissPreview("dismissed-input");
      }
    };

    const handleBlurDismiss = () => {
      if (this.isTestPreview) return;
      if (isSideMenuOpen()) {
        this.clearHoverTimer();
        this.candidateEl = null;
        this.setState({
          activeTarget: null,
          activePreview: null,
          activeLocalOverview: null,
          activeHltb: null,
          activeAchievements: null,
          activeMinHoverElapsed: false,
          activeRevealed: false,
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
    spDoc.addEventListener("keydown", handleKeyDownDismiss, true);
    spWin.addEventListener("vgp_onbuttondown", handleGamepadButtonDown, true);
    spWin.addEventListener("vgp_ondirection", handleUserPointerOrDirection, true);
    spWin.addEventListener("blur", handleBlurDismiss);
    spWin.addEventListener("resize", updateViewport);

    const watchdogId = window.setInterval(() => {
      if (this.isTestPreview) return;

      const pathname = getCurrentPathname(spWin);
      const routeAllowed = isPreviewAllowedOnRoute(pathname, this.state.settings);
      const sideMenu = isSideMenuOpen();
      diagnosticsStore.update({
        route: pathname || "(root)",
        routeAllowed,
        sideMenuOpen: sideMenu,
      });

      const current = this.state.activeTarget;
      if (current) {
        if (sideMenu) {
          this.clearHoverTimer();
          this.candidateEl = null;
          this.setState({
            activeTarget: null,
            activePreview: null,
            activeLocalOverview: null,
            activeHltb: null,
            activeAchievements: null,
            activeMinHoverElapsed: false,
            activeRevealed: false,
          });
          return;
        }
        if (
          !current.element.isConnected ||
          !routeAllowed ||
          hasBlockingModalOrMenu(spDoc)
        ) {
          this.dismissPreview("watchdog-dismiss");
          return;
        }

        const nextRect = current.element.getBoundingClientRect();
        const moved =
          Math.abs(nextRect.left - current.rect.left) > 12 ||
          Math.abs(nextRect.top - current.rect.top) > 12;
        if (moved) {
          this.dismissPreview("card-moved");
          return;
        }
      } else if (!sideMenu) {
        const focusedMatch = resolveFocusedMatch();
        if (focusedMatch && focusedMatch.element !== this.candidateEl) {
          scheduleMatch(focusedMatch);
        } else if (!focusedMatch) {
          const targetEl =
            (spDoc.activeElement && spDoc.activeElement !== spDoc.body
              ? spDoc.activeElement
              : null) || getFocusedGamepadElement();
          if (targetEl && isLikelyLibraryCardElement(targetEl) && !extractAppIdFromCard(targetEl)) {
            diagnosticsStore.update({ lastState: "card-found-no-appid" });
          }
        }
      }
    }, 300);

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
      spDoc.removeEventListener("keydown", handleKeyDownDismiss, true);
      spWin.removeEventListener("vgp_onbuttondown", handleGamepadButtonDown, true);
      spWin.removeEventListener("vgp_ondirection", handleUserPointerOrDirection, true);
      spWin.removeEventListener("blur", handleBlurDismiss);
      spWin.removeEventListener("resize", updateViewport);
      styleEl?.remove();
      rootEl?.remove();
    };
  }

  /**
   * Launch an installed/non-Steam game or open Steam's install wizard for an uninstalled game.
   */
  triggerPrimaryAction(): void {
    const target = this.state.activeTarget;
    if (!target) return;
    const overview =
      this.state.activeLocalOverview || getLocalAppOverview(target.appId);
    const appId = target.appId;
    this.dismissPreview("action-triggered");
    const action = launchOrInstallApp(appId, overview);
    diagnosticsStore.update({ lastState: `action:${action}` });
  }

  /**
   * Close QAM and display a centered 6-second test preview using real backend data.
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
    this.clearTestTimer();

    const vw = spWin.innerWidth || 1280;
    const vh = spWin.innerHeight || 800;
    const testAppId = diagnosticsStore.getSnapshot().lastAppId || 413150;
    const anchorRect: RectBox = {
      left: Math.round((vw - 180) / 2),
      top: Math.round((vh - 270) / 2),
      width: 180,
      height: 270,
      right: Math.round((vw + 180) / 2),
      bottom: Math.round((vh + 270) / 2),
    };

    this.isTestPreview = true;
    this.setState({
      viewport: { width: vw, height: vh },
      activeTarget: {
        appId: testAppId,
        element: spWin.document.body,
        rect: anchorRect,
      },
      activeMinHoverElapsed: true,
      activeRevealed: false,
    });
    void this.loadPreviewForApp(testAppId);

    this.testTimerId = window.setTimeout(() => {
      this.dismissPreview("test-finished");
    }, 6000);
  }
}

export const previewController = new PreviewController();
