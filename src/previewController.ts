import { mediaState } from "./utils/media";
import {
  fetchHeader,
  fetchGamePreview,
  fetchHltbTime,
  fetchPreviewExtra,
  notifyConnectionRestored,
} from "./api";
import { diagnosticsStore } from "./diagnosticsStore";
import { settingsStore } from "./settingsStore";
import {
  buildPreviewStyles,
  PREVIEW_STYLE_ELEMENT_ID,
} from "./styles/previewStyles";
import {
  DEFAULT_SETTINGS,
  type CardTarget,
  type FocusedCardPrompt,
  type GamePreviewData,
  type HltbData,
  type LocalAppOverview,
  type PluginSettings,
  type PreviewExtra,
  type PreviewExtraKind,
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
import { resolveSplitWidth } from "./utils/positioning";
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
  type SteamChromeMetrics,
} from "./utils/splitHost";
import {
  closeSideMenusSafe,
  contextMenuLayer,
  getCurrentPathname,
  getFocusedGamepadElement,
  getLocalAppOverview,
  getLocalAppTitle,
  getSteamOverlay,
  hasBlockingModalOrMenu,
  isSideMenuOpen,
  resolveSPWindow,
} from "./utils/steamClient";
import { getPreviewPage, isPreviewAllowedOnRoute } from "./utils/previewRoute";
import { getHeroicStoreAppId } from "./utils/heroicBridge";
import { getShortcutButtonCode, getShortcutLabel, MEDIA_KEY, MUTE_KEY, PREVIEW_KEY } from "./utils/reviewHelpers";
import { AsyncLruCache } from "./utils/memoryCache";
import { getFocusNavController } from "@decky/ui";

// Steam uses this navigation source for keyboard-generated virtual gamepad events.
const KEYBOARD_SIMULATOR = 2;
const MOUSE = 3;
const MAX_MEMORY_CACHE = 80;
const STICKY_SWITCH_DEBOUNCE_MS = 180;
const TRAILER_SETTLE_MS = 220;
const MEMORY_TTL_MS = 30 * 60 * 1000;
const RETRY_MS = 2 * 60 * 1000;
const WINDOW_CHECK_MS = 1000;
const PORTAL_ROOT_ID = "decky-library-preview-root";

export interface PreviewOverlayState {
  portalContainer: HTMLElement | null;
  activeTarget: CardTarget | null;
  // The Steam release to show, which differs from activeTarget.appId for matched Heroic shortcuts.
  activeStoreAppId: number | null;
  focusedPrompt: FocusedCardPrompt | null;
  keyboardActive: boolean;
  sessionOpen: boolean;
  // Steam's context menu is open over the inspector, which keeps its game until it closes.
  menuOpen: boolean;
  activePreview: GamePreviewData | null;
  activeLocalOverview: LocalAppOverview | null;
  activeHltb: HltbData | null;
  activeTrailerMuted: boolean | null;
  activeMediaCycleIndex: number;
  deferTrailer: boolean;
  offline: boolean;
  // undefined while loading, null when the player should use its fallback URLs.
  cachedHeader: string | null | undefined;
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
  private sessionPage: ReturnType<typeof getPreviewPage> = null;
  private state: PreviewOverlayState = {
    portalContainer: null,
    activeTarget: null,
    activeStoreAppId: null,
    focusedPrompt: null,
    keyboardActive: false,
    sessionOpen: false,
    menuOpen: false,
    activePreview: null,
    activeLocalOverview: null,
    activeHltb: null,
    activeTrailerMuted: null,
    activeMediaCycleIndex: 0,
    deferTrailer: false,
    offline: false,
    cachedHeader: null,
    chromeHeaderHeight: 48,
    chromeFooterHeight: 48,
    footerHintsSlot: null,
    viewport: { width: 1280, height: 800 },
    settings: { ...DEFAULT_SETTINGS },
  };

  private listeners: Set<OverlayListener> = new Set();
  private cacheGeneration = 0;
  // The last HowLongToBeat lookup the open preview asked for, even one its settings blocked.
  private hltbRequest: { target: CardTarget; storeAppId: number | null; gameName: string } | null = null;
  private hltbWait: AbortController | null = null;
  private extraWaits = new Map<PreviewExtraKind, AbortController>();
  private memoryCache = new AsyncLruCache<number, GamePreviewData>({
    maxEntries: MAX_MEMORY_CACHE,
    shouldCache: (result) =>
      result.status === "ok" || result.status === "not_found",
    getTtlMs: (result) => result.stale ? RETRY_MS : MEMORY_TTL_MS,
  });
  private extraCache = new AsyncLruCache<string, PreviewExtra>({
    maxEntries: MAX_MEMORY_CACHE * 4,
    getTtlMs: (patch) => patch.reviewsReady || patch.protondbReady || patch.recentReady
      ? MEMORY_TTL_MS : RETRY_MS,
  });
  private hltbCache = new AsyncLruCache<string, HltbData>({
    maxEntries: MAX_MEMORY_CACHE,
    shouldCache: (result) =>
      result.status === "ok" || result.status === "not_found",
  });
  private trailerTimerId: number | null = null;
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
  private chromeMetrics: SteamChromeMetrics | null = null;
  private chromeResize: ResizeObserver | null = null;
  private requestFocusSync: (() => void) | null = null;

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

  private setState(patch: Partial<PreviewOverlayState>, layoutChanged = false): void {
    if ("activeTarget" in patch) {
      this.cancelHltbWait();
      this.cancelExtraWaits();
      this.hltbRequest = null;
    }
    if (patch.sessionOpen === false) {
      this.sessionPage = null;
      this.clearTrailerTimer();
      patch.deferTrailer = false;
      patch.cachedHeader = null;
      patch.menuOpen = false;
    }
    const menuChanged = "menuOpen" in patch && patch.menuOpen !== this.state.menuOpen;
    this.state = { ...this.state, ...patch };
    if (menuChanged) this.syncMenuLayer();
    if (layoutChanged || "activeTarget" in patch || "focusedPrompt" in patch ||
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

  /**
   * Steam draws the context menu and its dimmed backdrop below the preview's layer. Move the
   * preview under them while the menu is open so it dims with the library.
   */
  private syncMenuLayer(): void {
    const root = this.state.portalContainer;
    if (!root?.style) return;
    try {
      if (this.state.menuOpen) {
        root.style.setProperty("z-index", String(contextMenuLayer(root.ownerDocument)));
      } else {
        root.style.removeProperty("z-index");
      }
    } catch {
      // Ignore a window that Steam has already destroyed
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

    if (!needsChromeMetrics) {
      this.chromeResize?.disconnect();
      this.chromeMetrics = null;
    } else if (!this.chromeMetrics || this.chromeMetrics.headerEl?.isConnected === false ||
               this.chromeMetrics.footerEl?.isConnected === false) {
      this.chromeMetrics = resolveSteamChromeMetrics(
        spDoc, this.steamChromeClasses, vw, vh, PORTAL_ROOT_ID
      );
      const { headerEl, footerEl } = this.chromeMetrics;
      this.chromeResize?.disconnect();
      if (headerEl) this.chromeResize?.observe(headerEl);
      if (footerEl && this.chromeResize) {
        this.chromeResize.observe(footerEl);
        for (const child of Array.from(footerEl.children)) this.chromeResize.observe(child);
      }
    }
    const chromeMetrics = this.chromeMetrics;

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

    const clampedWidth = resolveSplitWidth(this.state.settings, vw);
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

    if (docEl.style.getPropertyValue(SPLIT_WIDTH_CSS_VAR) !== `${clampedWidth}px`) {
      docEl.style.setProperty(SPLIT_WIDTH_CSS_VAR, `${clampedWidth}px`);
    }
    if (!this.splitWasActive) docEl.classList.add(SPLIT_ACTIVE_CLASS);
    this.splitWasActive = true;
    if (diagnosticsStore.observing) {
      diagnosticsStore.update({ splitHost: describeSplitHost(this.splitHostEl, hostMode) });
    }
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
      const previous = this.state.settings;
      const resetMedia = next.playbackMode !== previous.playbackMode || next.reduceMotion !== previous.reduceMotion;
      if (resetMedia) this.clearTrailerTimer();
      this.setState({ settings: next, ...(resetMedia && { activeMediaCycleIndex: 0, deferTrailer: false }) });
      this.requestFocusSync?.();
      const { activeTarget, activeStoreAppId } = this.state;
      if (next.enabled && activeTarget && activeStoreAppId && this.state.activePreview?.status === "ok") {
        if (!previous.showCompatibilityBadges && next.showCompatibilityBadges) {
          void this.loadExtra(activeStoreAppId, "protondb");
        }
        if (!previous.showRecentReviews && next.showRecentReviews) {
          void this.loadExtra(activeStoreAppId, "recent");
        }
      }
      // A lookup the settings blocked runs once they allow it.
      const hltbAllowed = (previous.hltbDisplay === "off" && next.hltbDisplay !== "off") ||
        (!previous.hltbNonSteam && next.hltbNonSteam);
      const request = this.hltbRequest;
      if (next.hltbDisplay === "off" || (request?.storeAppId === null && !next.hltbNonSteam)) {
        this.cancelHltbWait();
      }
      if (next.enabled && hltbAllowed && request && request.target === activeTarget) {
        void this.loadHltbForApp(request.target, request.storeAppId, request.gameName);
      }
      if (!next.enabled) {
        this.dismissPreview("disabled");
      }
    });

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
    if (this.settingsUnsub) {
      this.settingsUnsub();
      this.settingsUnsub = null;
    }
    settingsStore.stop();
    this.detachFromSPWindow();
    diagnosticsStore.update({ renderMode: "none", lastState: "stopped" });
  }

  /** The global component can mount after the fallback did. Never render the overlay twice. */
  releaseFallback(): void {
    const unmount = this.fallbackUnmount;
    this.fallbackUnmount = null;
    if (!unmount) return;
    // React warns when one root is unmounted while another is committing.
    window.setTimeout(() => {
      try {
        unmount();
      } catch {
        // Ignore
      }
    }, 0);
  }

  private detachFromSPWindow(): void {
    this.clearStickyTimers();
    this.clearTestTimer();
    if (this.fallbackTimerId !== null) {
      window.clearTimeout(this.fallbackTimerId);
      this.fallbackTimerId = null;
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
      try {
        this.spCleanup();
      } catch {
        // Ignore a window that Steam has already destroyed
      }
      this.spCleanup = null;
    }

    this.spWin = null;
    this.candidateEl = null;
    this.currentFocusedMatch = null;
    this.setState({
      portalContainer: null,
      keyboardActive: false,
      activeTarget: null,
      activeStoreAppId: null,
      focusedPrompt: null,
      sessionOpen: false,
      activePreview: null,
      activeLocalOverview: null,
      activeHltb: null,
      activeTrailerMuted: null,
      activeMediaCycleIndex: 0,
    });
    diagnosticsStore.update({
      spConnected: false,
      renderMode: diagnosticsStore.getSnapshot().hostMounted ? "global" : "none",
    });
  }

  toggleActiveTrailerMute(): void {
    if (!this.state.activeTarget) return;
    const currentMuted =
      this.state.activeTrailerMuted ?? this.state.settings.muteTrailer;
    this.setState({ activeTrailerMuted: !currentMuted });
  }

  cycleActiveMedia(): void {
    if (!this.state.activeTarget) return;
    this.clearTrailerTimer();
    this.setState({
      deferTrailer: false,
      activeMediaCycleIndex: this.state.activeMediaCycleIndex + 1,
    });
  }

  /**
   * Steam can replace its window during startup and whenever Big Picture is closed and
   * reopened, so keep following it instead of attaching once.
   */
  private beginSPAttachLoop(): void {
    const syncWindow = () => {
      if (!this.started) return;
      if (this.spWin) {
        // Overlay windows can take focus temporarily, so keep a window that is still usable.
        const root = this.state.portalContainer;
        if (!this.spWin.closed && root?.isConnected && root.ownerDocument === this.spWin.document) return;
        this.detachFromSPWindow();
      }
      const resolved = resolveSPWindow();
      if (resolved) this.attachToSPWindow(resolved);
      else diagnosticsStore.update({ lastState: "waiting-for-sp-window" });
    };

    syncWindow();
    this.spPollTimerId = window.setInterval(syncWindow, WINDOW_CHECK_MS);
  }

  private clearTrailerTimer(): void {
    if (this.trailerTimerId !== null) window.clearTimeout(this.trailerTimerId);
    this.trailerTimerId = null;
  }

  private scheduleTrailer(): void {
    if (!this.state.deferTrailer || this.trailerTimerId !== null) return;
    this.trailerTimerId = window.setTimeout(() => {
      this.trailerTimerId = null;
      this.setState({ deferTrailer: false });
    }, TRAILER_SETTLE_MS);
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
            title: getLocalAppTitle(this.currentFocusedMatch.appId),
          }
        : null;

    this.setState({
      activeTarget: null,
      activeStoreAppId: null,
      focusedPrompt: nextPrompt,
      sessionOpen: false,
      activePreview: null,
      activeLocalOverview: null,
      activeHltb: null,
      activeTrailerMuted: null,
      activeMediaCycleIndex: 0,
    });
    diagnosticsStore.update({ lastState: reason });
  }

  clearMemoryCache(): void {
    this.cancelHltbWait();
    this.cancelExtraWaits();
    this.cacheGeneration++;
    this.memoryCache.clear();
    this.extraCache.clear();
    this.hltbCache.clear();
  }

  private fetchPreviewCached(storeAppId: number): Promise<GamePreviewData> {
    const generation = this.cacheGeneration;
    return this.memoryCache.getOrFetch(storeAppId, async () => {
      const initial = await fetchGamePreview(storeAppId, true, this.state.offline);
      if (!initial.stale || this.state.offline || generation !== this.cacheGeneration) return initial;
      if (this.state.activeStoreAppId === storeAppId) {
        this.setState({ activePreview: initial });
        void this.loadHeader(storeAppId, true);
      }
      // Coalesce revalidation with the original request, including rapid A-B-A navigation.
      try {
        const refreshed = await fetchGamePreview(storeAppId, false);
        return refreshed.status === "ok" || refreshed.status === "not_found" ? refreshed : initial;
      } catch {
        return initial;
      }
    });
  }

  private async loadHeader(storeAppId: number, cacheOnly: boolean): Promise<void> {
    const generation = this.cacheGeneration;
    const target = this.state.activeTarget;
    const header = await fetchHeader(storeAppId, cacheOnly).catch(() => null);
    if (this.state.activeTarget === target && generation === this.cacheGeneration &&
        (!cacheOnly || this.state.cachedHeader === undefined)) {
      this.setState({ cachedHeader: header });
    }
  }

  private cancelExtraWaits(): void {
    for (const wait of this.extraWaits.values()) wait.abort();
    this.extraWaits.clear();
  }

  private async loadExtra(storeAppId: number, kind: PreviewExtraKind): Promise<void> {
    if (kind !== "reviews") {
      // The backend refuses disabled extras. Don't cache that refusal while enabling them.
      const permission = kind === "recent" ? "showRecentReviews" : "showCompatibilityBadges";
      if (settingsStore.isPending(permission)) {
        if (this.extraWaits.has(kind)) return;
        const wait = new AbortController();
        this.extraWaits.set(kind, wait);
        await settingsStore.whenSettled(wait.signal, [permission]);
        if (wait.signal.aborted) return;
        this.extraWaits.delete(kind);
      }
      if (!this.state.settings[permission] || this.state.activeStoreAppId !== storeAppId) return;
    }
    if (this.state.offline || this.state.activePreview?.offline || this.state.activePreview?.stale) return;
    const generation = this.cacheGeneration;
    try {
      const patch = await this.extraCache.getOrFetch(
        `${storeAppId}:${kind}`, () => fetchPreviewExtra(storeAppId, kind)
      );
      const current = this.state.activePreview;
      if (generation === this.cacheGeneration && current?.appId === storeAppId &&
          this.state.activeStoreAppId === storeAppId && Object.keys(patch).length) {
        this.setState({ activePreview: { ...current, ...patch } });
      }
    } catch {
      // Optional services must not interrupt playback.
    }
  }

  private fetchHltbCached(appId: number, gameName: string): Promise<HltbData> {
    const cacheKey = `${appId}:${gameName.trim().toLowerCase()}`;
    return this.hltbCache.getOrFetch(cacheKey, () =>
      fetchHltbTime(appId, gameName, this.state.offline)
    );
  }

  private cancelHltbWait(): void {
    this.hltbWait?.abort();
    this.hltbWait = null;
  }

  private async loadHltbForApp(
    target: CardTarget, storeAppId: number | null, gameName: string
  ): Promise<void> {
    this.cancelHltbWait();
    this.hltbRequest = { target, storeAppId, gameName };
    const { hltbDisplay, hltbNonSteam } = this.state.settings;
    if (hltbDisplay === "off" || (storeAppId === null && !hltbNonSteam)) {
      // If saved permissions arrive later, the settings subscriber resumes this lookup.
      void settingsStore.init();
      return;
    }
    const generation = this.cacheGeneration;
    // Steam titles need only the display setting. Shortcut names need both permissions.
    const wait = new AbortController();
    this.hltbWait = wait;
    await settingsStore.whenSettled(wait.signal,
      storeAppId === null ? ["hltbDisplay", "hltbNonSteam"] : ["hltbDisplay"]);
    if (wait.signal.aborted) return;
    this.hltbWait = null;
    if (generation !== this.cacheGeneration || this.state.activeTarget !== target) return;
    // Steam can flag a shortcut with an ordinary app ID. Use the backend's title-only ID (0)
    // in that case so it rechecks the non-Steam permission before sending the name.
    const lookupId = storeAppId ?? (isNonSteamAppId(target.appId) ? target.appId : 0);
    try {
      const result = await this.fetchHltbCached(lookupId, gameName);
      if (generation === this.cacheGeneration && this.state.activeTarget === target) {
        this.setState({ activeHltb: result });
      }
    } catch {
      // HLTB lookup is a non-blocking enhancement
    }
  }

  private async loadPreviewForApp(target: CardTarget, preserveMute: boolean): Promise<void> {
    const { appId } = target;
    const generation = this.cacheGeneration;
    const overview = getLocalAppOverview(appId);
    // Steam treats Heroic games as shortcuts, but Heroic Integration may know their Steam release.
    const storeAppId = isNonSteamAppId(appId) ? getHeroicStoreAppId(appId)
      : overview?.isNonSteam ? null : appId;
    const placeholder: GamePreviewData = {
      appId: storeAppId ?? appId,
      status: storeAppId === null ? "non_steam" : "loading",
      title: overview?.displayName || null,
      shortDescription: "",
      headerImage: null,
      genres: [],
      metacriticScore: null,
      reviewScoreDesc: null,
      reviewPercent: null,
      totalReviews: 0,
      deckCategory: overview?.deckCategory ?? 0,
      protondbTier: null,
      trailer: null,
      trailers: [],
      screenshots: [],
      cached: false,
    };
    const cached = storeAppId === null ? undefined : this.memoryCache.get(storeAppId);
    const withExtras = (preview: GamePreviewData) => ({
      ...preview,
      ...(!preview.recentReady && this.extraCache.get(`${storeAppId}:recent`)),
      ...(!preview.reviewsReady && this.extraCache.get(`${storeAppId}:reviews`)),
      ...(!preview.protondbReady && this.extraCache.get(`${storeAppId}:protondb`)),
    });

    const initial = cached ? withExtras(cached) : placeholder;
    this.clearTrailerTimer();
    this.setState({
      activeTarget: target,
      activeStoreAppId: storeAppId,
      focusedPrompt: null,
      sessionOpen: true,
      activePreview: initial,
      cachedHeader: undefined,
      activeLocalOverview: overview,
      activeHltb: null,
      activeTrailerMuted: preserveMute ? this.state.activeTrailerMuted : null,
      activeMediaCycleIndex: 0,
      deferTrailer: preserveMute && this.state.settings.playbackMode === "automatic" &&
        !this.state.settings.reduceMotion && !this.state.offline && storeAppId !== null,
    });
    this.scheduleTrailer();
    diagnosticsStore.update({
      lastAppId: appId,
      lastTitle: overview?.displayName || null,
      lastState: "showing",
    });

    // Steam names its own games, so their lookup starts at once. A shortcut has the name the user
    // gave it: a matched Heroic game waits for its Steam title, and the rest need permission.
    const shortcut = isNonSteamAppId(appId) || Boolean(overview?.isNonSteam);
    const localName = overview?.displayName || null;
    if (localName && (!shortcut || storeAppId === null)) {
      void this.loadHltbForApp(target, storeAppId, localName);
    }
    if (storeAppId === null) return;

    try {
      const result = cached ?? await this.fetchPreviewCached(storeAppId);
      if (this.state.activeTarget !== target || generation !== this.cacheGeneration) return;
      const preview = cached ? initial : withExtras(result);
      if (!cached) this.setState({ activePreview: preview });
      if (preview.title) {
        diagnosticsStore.update({ lastTitle: preview.title });
        if (shortcut || !localName) void this.loadHltbForApp(target, storeAppId, preview.title);
      } else if (shortcut && localName) {
        // Without a Steam title, a matched shortcut falls back to its library name if allowed.
        void this.loadHltbForApp(target, null, localName);
      }
      if (preview.status !== "ok") {
        this.setState({ cachedHeader: null });
        return;
      }
      void this.loadHeader(storeAppId, this.state.offline || !!preview.offline);
      if (preview.stale || this.state.offline || preview.offline) return;
      if (!preview.reviewsReady) void this.loadExtra(storeAppId, "reviews");
      if (this.state.settings.showCompatibilityBadges && !preview.protondbReady) {
        void this.loadExtra(storeAppId, "protondb");
      }
      if (this.state.settings.showRecentReviews && !preview.recentReady) {
        void this.loadExtra(storeAppId, "recent");
      }
    } catch (err) {
      if (this.state.activeTarget !== target || generation !== this.cacheGeneration) return;
      diagnosticsStore.update({ lastError: `fetchGamePreview(${storeAppId}): ${String(err)}` });
      this.setState({ activePreview: { ...placeholder, status: "error" }, cachedHeader: null });
      if (shortcut && localName) void this.loadHltbForApp(target, null, localName);
    }
  }

  /** The backend keeps failures for a minute. Retry them now, then reload the open preview. */
  private async retryAfterReconnect(): Promise<void> {
    // Clear only after the backend has heard: a lookup in between would get its saved failure.
    await notifyConnectionRestored().catch(() => undefined);
    // A second disconnect may already have started a cache-only preview.
    if (this.state.offline) return;
    this.clearMemoryCache();
    const target = this.state.activeTarget;
    if (target) void this.loadPreviewForApp(target, true);
  }

  private attachToSPWindow(spWin: Window): void {
    const spDoc = spWin.document;
    if (!spDoc || !spDoc.head || !spDoc.body) return;

    this.spWin = spWin;
    this.setState({ offline: spWin.navigator?.onLine === false });
    const syncConnection = () => {
      const offline = spWin.navigator?.onLine === false;
      if (offline === this.state.offline) return;
      this.setState({ offline });
      if (!offline) void this.retryAfterReconnect();
    };
    spWin.addEventListener("offline", syncConnection);
    spWin.addEventListener("online", syncConnection);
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
      const width = spWin.innerWidth || 1280;
      const height = spWin.innerHeight || 800;
      if (width === this.state.viewport.width && height === this.state.viewport.height) return;
      this.chromeMetrics = null;
      this.setState({ viewport: { width, height } });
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

    // Steam can clear focus as the mouse moves from a card to the footer.
    let mouseCard: FoundCardMatch | null = null;
    let mousePath = "";
    let hoverTimer: number | null = null;
    const cancelHover = () => {
      if (hoverTimer !== null) window.clearTimeout(hoverTimer);
      hoverTimer = null;
    };
    const clearMouseCard = () => {
      cancelHover();
      mouseCard = null;
    };
    // Chromium sends mouseover when the grid scrolls or reflows under a still pointer, and for
    // touch taps. Only a real move counts as mouse use, until the next D-pad or button press.
    let pointerMoved = false;
    let lastPointer: { x: number; y: number } | null = null;
    const isTouch = (evt: MouseEvent) =>
      (evt as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } | null })
        .sourceCapabilities?.firesTouchEvents === true;
    const endPointerUse = () => {
      pointerMoved = false;
      clearMouseCard();
    };

    const resolveFocusedMatch = (): FoundCardMatch | null => {
      if (mouseCard) {
        const match = mousePath === getCurrentPathname(spWin) && findCardElementFromNode(mouseCard.element);
        if (match && match.element === mouseCard.element && match.appId === mouseCard.appId) return match;
        mouseCard = null;
      }
      const activeEl = spDoc.activeElement;
      if (activeEl && activeEl !== spDoc.body) {
        if (rootEl?.contains(activeEl) && this.state.activeTarget) {
          return {
            element: this.state.activeTarget.element,
            appId: this.state.activeTarget.appId,
          };
        }
        if (diagnosticsStore.observing) diagnosticsStore.update({ focusedSummary: summarizeElement(activeEl) });
        // A tab header can retain DOM focus while gamepad focus moves to the grid.
        // The card extractor excludes tab controls from each individual lookup.
        const fromActive = findCardElementFromNode(activeEl);
        if (fromActive) return fromActive;
      }

      const navEl = getFocusedGamepadElement();
      if (navEl) {
        if (!activeEl || activeEl === spDoc.body) {
          if (diagnosticsStore.observing) diagnosticsStore.update({ focusedSummary: summarizeElement(navEl) });
        }
        const fromNav = findCardElementFromNode(navEl);
        if (fromNav) return fromNav;
      }

      const focusedNodes = spDoc.querySelectorAll(".gpfocus");
      if (focusedNodes.length > 0) {
        const lastFocused = focusedNodes[focusedNodes.length - 1];
        if (!navEl && (!activeEl || activeEl === spDoc.body)) {
          if (diagnosticsStore.observing) diagnosticsStore.update({ focusedSummary: summarizeElement(lastFocused) });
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
      if (el === mouseCard?.element) return true;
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
      if (this.sessionPage === getPreviewPage(pathname)) return false;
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

      if (!this.state.sessionOpen) this.sessionPage = getPreviewPage(latestRoute);
      if (this.state.activeTarget?.element === el && this.state.activeTarget.appId === appId) {
        updateViewport();
        return;
      }

      const cardImgEl =
        typeof el.querySelector === "function" ? el.querySelector("img") : null;
      const cardImageUrl =
        cardImgEl?.getAttribute("src") || cardImgEl?.currentSrc || null;

      const target: CardTarget = { appId, element: el, rect, cardImageUrl };
      updateViewport();
      this.candidateEl = el;
      this.currentFocusedMatch = { element: el, appId };
      observeChanges(true);
      void this.loadPreviewForApp(target, opts.preserveMute);
    };

    this.openFocusedTestCard = () => {
      if (isSideMenuOpen() || hasBlockingModalOrMenu(spDoc)) return false;
      const match = resolveFocusedMatch();
      if (!match) return false;
      activateCardTarget(match.element, match.appId, { preserveMute: false });
      return this.state.activeTarget?.element === match.element;
    };

    const scheduleMatch = (settled?: FoundCardMatch) => {
      const { settings, sessionOpen, activeTarget, focusedPrompt } = this.state;
      if (!settings.enabled) {
        clearMouseCard();
        observeChanges(false);
        return;
      }
      const pathname = getCurrentPathname(spWin);
      const routeAllowed = isPreviewAllowedOnRoute(pathname, settings);
      if (dismissOnPageChange(pathname)) {
        observeChanges(routeAllowed && settings.showTriggerPrompt);
        return;
      }
      const sideMenu = isSideMenuOpen();
      if (diagnosticsStore.observing) {
        diagnosticsStore.update({ route: pathname || "(root)", routeAllowed, sideMenuOpen: sideMenu });
      }

      // The shortcut resolves its own target, so hidden prompts require no polling.
      const track = sessionOpen || settings.showTriggerPrompt || diagnosticsStore.observing;
      observeChanges(routeAllowed && track);
      const overlay = routeAllowed && !sideMenu && track ? getSteamOverlay(spDoc) : null;
      // Focus moves into Steam's context menu, so keep showing the same game until it closes.
      if (overlay === "menu" && sessionOpen) {
        this.clearStickyTimers();
        this.scheduleTrailer();
        if (!this.state.menuOpen) {
          this.setState({ menuOpen: true });
          diagnosticsStore.update({ lastState: "context-menu" });
        }
        return;
      }
      if (overlay !== "none") {
        clearMouseCard();
        this.currentFocusedMatch = null;
        if (this.candidateEl || activeTarget || focusedPrompt) {
          this.dismissPreview(!routeAllowed ? "blocked-route" : sideMenu ? "side-menu" : "idle");
        }
        return;
      }
      if (this.state.menuOpen) this.setState({ menuOpen: false });

      const match = resolveFocusedMatch();
      const previous = this.currentFocusedMatch;
      this.currentFocusedMatch = match;
      if (!match) {
        this.clearStickyTimers();
        if (sessionOpen) this.scheduleTrailer();
        this.candidateEl = null;
        if (!sessionOpen && focusedPrompt) this.dismissPreview("idle");
        if (diagnosticsStore.observing) {
          const el = spDoc.activeElement !== spDoc.body ? spDoc.activeElement : getFocusedGamepadElement();
          if (el && isLikelyLibraryCardElement(el) && !extractAppIdFromCard(el)) {
            diagnosticsStore.update({ lastState: "card-found-no-appid" });
          }
        }
        return;
      }

      const { element: el, appId } = match;
      // Virtualised grids can reuse one DOM node for several different games.
      const unchanged = previous?.element === el && previous.appId === appId;
      if (!sessionOpen) {
        if (unchanged && this.candidateEl === el &&
            Boolean(focusedPrompt) === settings.showTriggerPrompt) return;
        this.candidateEl = el;
        const title = getLocalAppTitle(appId);
        if (settings.showTriggerPrompt || focusedPrompt) {
          this.setState({ focusedPrompt: settings.showTriggerPrompt ? { appId, title } : null });
        }
        diagnosticsStore.update({ lastAppId: appId, lastTitle: title, lastState: "ready-for-shortcut" });
        return;
      }

      if (activeTarget?.element === el && activeTarget.appId === appId) {
        this.clearStickyTimers();
        this.candidateEl = el;
        this.scheduleTrailer();
        return;
      }
      if (settled?.element === el && settled.appId === appId) {
        activateCardTarget(el, appId, { preserveMute: true });
        return;
      }
      if (unchanged && this.stickySwitchTimerId !== null) return;
      this.clearStickyTimers();
      this.clearTrailerTimer();
      this.candidateEl = el;
      if (diagnosticsStore.observing) {
        diagnosticsStore.update({ lastAppId: appId, lastTitle: getLocalAppTitle(appId), lastState: "sticky-switching" });
      }
      this.stickySwitchTimerId = window.setTimeout(() => {
        this.stickySwitchTimerId = null;
        scheduleMatch(match);
      }, STICKY_SWITCH_DEBOUNCE_MS);
    };

    let rafId: number | null = null;
    let layoutDirty = false;
    const takeLayoutChange = () => {
      // Steam restyles its header while a context menu is open. Measure once it closes.
      if (!layoutDirty || this.state.menuOpen) return;
      layoutDirty = false;
      this.chromeMetrics = null;
    };
    const syncFocusWithRaf = () => {
      if (!this.state.settings.enabled || rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        takeLayoutChange();
        scheduleMatch();
        takeLayoutChange();
        if (!this.state.menuOpen && !this.chromeMetrics &&
            (this.state.activeTarget || this.state.focusedPrompt)) {
          this.setState({}, true);
        }
      });
    };
    this.requestFocusSync = () => {
      if (!this.state.settings.enabled) observeChanges(false);
      else syncFocusWithRaf();
    };

    // Ignore the initial resize notification after observing an element.
    const Resize = spDoc.defaultView?.ResizeObserver;
    if (Resize) {
      const sizes = new WeakMap<Element, DOMRectReadOnly>();
      this.chromeResize = new Resize((entries) => {
        for (const { target, contentRect } of entries) {
          const old = sizes.get(target);
          sizes.set(target, contentRect);
          if (old && (old.width !== contentRect.width || old.height !== contentRect.height)) {
            layoutDirty = true;
            syncFocusWithRaf();
          }
        }
      });
    }

    const setKeyboardActive = (keyboardActive: boolean) => {
      if (this.state.keyboardActive !== keyboardActive) this.setState({ keyboardActive });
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

    try {
      const source = getFocusNavController()?.NavigationSource;
      const updateSource = (value?: { eActivationSourceType?: number }) => {
        if (typeof value?.eActivationSourceType === "number") {
          const sourceType = value.eActivationSourceType;
          if (sourceType === MOUSE && !mouseCard) {
            mouseCard = this.currentFocusedMatch;
            mousePath = getCurrentPathname(spWin);
          }
          setKeyboardActive(sourceType === KEYBOARD_SIMULATOR || sourceType === MOUSE);
        }
      };
      updateSource(source?.Value);
      const sub = source?.Subscribe?.(updateSource);
      if (typeof sub?.Unregister === "function") navSubscriptions.push(sub);
    } catch {
      // Older clients can still switch hints through DOM events.
    }

    let observing = false;
    const observer = new MutationObserver((mutations) => {
      if (!this.state.settings.enabled) return;
      const chrome = this.chromeMetrics;
      const card = this.currentFocusedMatch?.element;
      let focusChanged = false;
      for (const m of mutations) {
        const el = m.target as Element;
        if (rootEl?.contains(el)) continue;
        if (chrome && (chrome.footerEl?.contains(el) || chrome.headerEl === el ||
            chrome.footerEl?.isConnected === false || chrome.headerEl?.isConnected === false)) {
          layoutDirty = true;
        }
        // Ignore unrelated list activity. A focused card can be recycled in place.
        const addedOverlay = m.type === "childList" && this.state.sessionOpen &&
          Array.from(m.addedNodes).some((node) => (node as Element).matches?.(
            '.gpfocus, [role="dialog"], .ModalOverlayContent, .FullModalOverlay'
          ));
        // While a context menu is open, any removal may be the menu closing.
        if (el === card || card?.contains(el) || card?.isConnected === false ||
            el.classList?.contains("gpfocus") || (el !== spDoc.body && el === spDoc.activeElement) ||
            (m.type === "childList" && (!card || this.state.menuOpen)) || addedOverlay) {
          focusChanged = true;
        }
        if (focusChanged && (layoutDirty || !chrome)) break;
      }
      if (focusChanged || layoutDirty) syncFocusWithRaf();
    });

    const observeChanges = (enabled: boolean) => {
      if (observing === enabled) return;
      observing = enabled;
      if (!enabled) {
        observer.disconnect();
        return;
      }
      observer.observe(spDoc.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["class", "data-appid", "data-app-id", "src"],
      });
    };

    const handleFocusIn = (evt: Event) => {
      const target = evt.target as Node | null;
      if (target && rootEl?.contains(target)) {
        return;
      }
      clearMouseCard();
      syncFocusWithRaf();
    };

    const shortcutsAllowed = () => !this.state.menuOpen &&
      isPreviewAllowedOnRoute(getCurrentPathname(spWin), this.state.settings) &&
      !hasBlockingModalOrMenu(spDoc);

    const handleMouseMove = (evt: MouseEvent) => {
      const previous = lastPointer;
      lastPointer = { x: evt.screenX, y: evt.screenY };
      // The first event only gives a starting point, because it may follow a touch or a scroll.
      if (!isTouch(evt) && previous && (previous.x !== evt.screenX || previous.y !== evt.screenY)) {
        pointerMoved = true;
      }
    };

    const handleMouseOver = (evt: MouseEvent) => {
      cancelHover();
      const target = evt.target as Element | null;
      const { settings, sessionOpen } = this.state;
      if (!pointerMoved || isTouch(evt) || !target || !settings.enabled || (!sessionOpen && !settings.showTriggerPrompt) ||
          rootEl.contains(target) || !isPreviewAllowedOnRoute(getCurrentPathname(spWin), settings)) return;
      // Crossing another game on the way to a button should not change the selection.
      hoverTimer = window.setTimeout(() => {
        hoverTimer = null;
        const match = findCardElementFromNode(target);
        if (!match || !shortcutsAllowed()) return;
        mouseCard = match;
        mousePath = getCurrentPathname(spWin);
        setKeyboardActive(true);
        scheduleMatch(match);
      }, STICKY_SWITCH_DEBOUNCE_MS);
    };

    const togglePreview = (evt: Event, promptedAppId?: number) => {
      if (!shortcutsAllowed()) return;
      const { activeTarget, sessionOpen } = this.state;

      if (activeTarget || sessionOpen) {
        this.dismissPreview("user-toggled-off", true);
      } else {
        const match = resolveFocusedMatch();
        if (!match || (promptedAppId !== undefined && match.appId !== promptedAppId)) return;
        this.clearStickyTimers();
        activateCardTarget(match.element, match.appId, { preserveMute: false });
        if (!this.state.sessionOpen) return;
      }
      evt.preventDefault();
      evt.stopPropagation();
    };

    const handleDirection = (evt: Event) => {
      endPointerUse();
      const detail = (evt as CustomEvent<{ source?: number }>)?.detail;
      setKeyboardActive(detail?.source === KEYBOARD_SIMULATOR);
      syncFocusWithRaf();
    };

    const handleGamepadButtonDown = (evt: Event) => {
      const detail = (evt as CustomEvent<{ button?: number; source?: number }>).detail;
      const buttonCode = detail?.button;
      if (typeof buttonCode !== "number") return;
      endPointerUse();
      setKeyboardActive(detail.source === KEYBOARD_SIMULATOR);

      const s = this.state.settings;
      if (!s.enabled || this.state.menuOpen || isSideMenuOpen()) return;
      if (buttonCode === getShortcutButtonCode(s.toggleShortcut)) {
        togglePreview(evt);
        return;
      }

      handleMediaShortcut(evt, buttonCode);
    };

    const handleMediaShortcut = (evt: Event, input: number | string, repeat = false) => {
      if (!this.state.activeTarget) return;
      const media = mediaState(this.state.activePreview, this.state.settings, this.state.activeMediaCycleIndex,
        this.state.deferTrailer, this.state.offline);
      const cycle = typeof input === "number"
        ? input === getShortcutButtonCode(media.cycle) : input === getShortcutLabel(media.cycle, MEDIA_KEY);
      const mute = typeof input === "number"
        ? input === getShortcutButtonCode(media.mute) : input === getShortcutLabel(media.mute, MUTE_KEY);
      if ((!cycle && !mute) || !shortcutsAllowed()) return;
      evt.preventDefault();
      evt.stopPropagation();
      if (repeat) return;
      if (cycle) this.cycleActiveMedia();
      else this.toggleActiveTrailerMute();
    };

    const handleShortcutClick = (evt: MouseEvent) => {
      if (evt.button !== 0 || evt.defaultPrevented) return;
      const button = (evt.target as Element | null)?.closest<HTMLButtonElement>("button[data-dlp-action]");
      if (!button || button.disabled) return;
      const action = button.dataset.dlpAction;
      const { activeTarget, focusedPrompt } = this.state;
      if (action === "preview" && !activeTarget && focusedPrompt) {
        togglePreview(evt, focusedPrompt.appId);
      } else if (action === "close" && activeTarget) {
        togglePreview(evt);
      } else if (action === "mute" || action === "cycle") {
        handleMediaShortcut(evt, action === "mute" ? MUTE_KEY : MEDIA_KEY);
      } else if (action === "open" && activeTarget && shortcutsAllowed()) {
        const { element, appId } = activeTarget;
        if (!element.isConnected || extractAppIdFromCard(element) !== appId) return;
        evt.preventDefault();
        evt.stopPropagation();
        element.click();
      }
    };

    const handleScroll = () => {
      if (this.state.sessionOpen) {
        syncFocusWithRaf();
      }
    };

    const handleKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === PREVIEW_KEY || evt.key === MEDIA_KEY || evt.key === MUTE_KEY) {
        const target = evt.target as HTMLElement | null;
        if (evt.defaultPrevented || evt.isComposing || evt.ctrlKey || evt.metaKey ||
            evt.altKey || evt.shiftKey || target?.isContentEditable ||
            target?.closest?.('input, textarea, select, [role="textbox"], [role="searchbox"]')) return;
        setKeyboardActive(true);
        if (evt.key === PREVIEW_KEY) {
          if (!evt.repeat) togglePreview(evt);
        } else {
          handleMediaShortcut(evt, evt.key, evt.repeat);
        }
        return;
      }
      if (evt.key === "Escape" && this.state.activeTarget !== null && !this.state.menuOpen) {
        this.dismissPreview("dismissed-input", true);
        return;
      }
      if (
        evt.key === "ArrowUp" ||
        evt.key === "ArrowDown" ||
        evt.key === "ArrowLeft" ||
        evt.key === "ArrowRight"
      ) {
        endPointerUse();
        setKeyboardActive(true);
        syncFocusWithRaf();
      }
    };

    const handleBlur = () => {
      clearMouseCard();
      this.currentFocusedMatch = null;
      if (this.state.sessionOpen || this.state.focusedPrompt) this.dismissPreview("window-blur");
    };

    rootEl.addEventListener("click", handleShortcutClick, true);
    spDoc.addEventListener("mousemove", handleMouseMove, { passive: true, capture: true });
    spDoc.addEventListener("mouseover", handleMouseOver, true);
    spDoc.addEventListener("focusin", handleFocusIn, true);
    spDoc.addEventListener("scroll", handleScroll, true);
    spDoc.addEventListener("wheel", handleScroll, { passive: true, capture: true });
    spDoc.addEventListener("keydown", handleKeyDown as EventListener, true);
    spWin.addEventListener("vgp_onbuttondown", handleGamepadButtonDown, true);
    spWin.addEventListener("vgp_ondirection", handleDirection, true);
    spWin.addEventListener("blur", handleBlur);
    spWin.addEventListener("resize", updateViewport);
    spWin.addEventListener("hashchange", syncFocusWithRaf);
    spWin.addEventListener("popstate", syncFocusWithRaf);

    // Recover missed Steam focus events. A delayed header/footer mount can
    // happen on startup, so retry missing measurements at most once per idle check.
    let lastIdleCheck = 0;
    const watchdogId = window.setInterval(() => {
      if (!this.state.settings.enabled) return;
      if (!this.state.sessionOpen && !this.state.settings.showTriggerPrompt &&
          !diagnosticsStore.observing && !observing) return;
      const now = Date.now();
      if (now - lastIdleCheck >= 1500) {
        lastIdleCheck = now;
        if (this.chromeMetrics && (!this.chromeMetrics.headerEl || !this.chromeMetrics.footerEl)) {
          layoutDirty = true;
        }
      } else if (!this.state.sessionOpen) {
        return;
      }
      syncFocusWithRaf();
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
      this.chromeResize?.disconnect();
      this.chromeResize = null;
      this.chromeMetrics = null;
      this.requestFocusSync = null;
      clearMouseCard();
      rootEl.removeEventListener("click", handleShortcutClick, true);
      spDoc.removeEventListener("mousemove", handleMouseMove, true);
      spDoc.removeEventListener("mouseover", handleMouseOver, true);
      spDoc.removeEventListener("focusin", handleFocusIn, true);
      spDoc.removeEventListener("scroll", handleScroll, true);
      spDoc.removeEventListener("wheel", handleScroll, true);
      spDoc.removeEventListener("keydown", handleKeyDown as EventListener, true);
      spWin.removeEventListener("vgp_onbuttondown", handleGamepadButtonDown, true);
      spWin.removeEventListener("vgp_ondirection", handleDirection, true);
      spWin.removeEventListener("offline", syncConnection);
      spWin.removeEventListener("online", syncConnection);
      spWin.removeEventListener("blur", handleBlur);
      spWin.removeEventListener("resize", updateViewport);
      spWin.removeEventListener("hashchange", syncFocusWithRaf);
      spWin.removeEventListener("popstate", syncFocusWithRaf);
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
