import { notifyConnectionRestored } from "./api";
import { DETAILS_SCROLL_EVENT } from "./utils/detailsLayout";
import { CardFocus } from "./controller/cardFocus";
import { FocusWatcher } from "./controller/focusWatcher";
import { listen, runAll } from "./controller/listen";
import {
  CLOSED_PREVIEW,
  initialOverlayState,
  type PreviewOverlayState,
} from "./controller/overlayState";
import { PreviewLoader } from "./controller/previewLoader";
import { KEYBOARD_SIMULATOR, MOUSE, ShortcutInput } from "./controller/shortcutInput";
import { SplitLayout } from "./controller/splitLayout";
import { diagnosticsStore } from "./diagnosticsStore";
import { settingsStore } from "./settingsStore";
import {
  buildPreviewStyles,
  PREVIEW_STYLE_ELEMENT_ID,
} from "./styles/previewStyles";
import type { CardTarget, PluginSettings, RectBox } from "./types";
import {
  extractAppIdFromCard,
  isLikelyLibraryCardElement,
  type FoundCardMatch,
} from "./utils/appIdExtractor";
import { getPreviewPage, isPreviewAllowedOnRoute } from "./utils/previewRoute";
import { buildSplitActiveCss } from "./utils/splitHost";
import {
  closeSideMenusSafe,
  contextMenuLayer,
  getCurrentPathname,
  getFocusedGamepadElement,
  getLocalAppTitle,
  getSteamOverlay,
  hasBlockingModalOrMenu,
  isSideMenuOpen,
  resolveSPWindow,
} from "./utils/steamClient";

export type { PreviewOverlayState } from "./controller/overlayState";

const STICKY_SWITCH_DEBOUNCE_MS = 180;
const TRAILER_SETTLE_MS = 220;
const WINDOW_CHECK_MS = 1000;
const FALLBACK_MOUNT_MS = 1500;
const TEST_PREVIEW_MS = 6000;
const PORTAL_ROOT_ID = "decky-library-preview-root";

type OverlayListener = (state: PreviewOverlayState) => void;
export type FallbackMountFn = (container: HTMLElement) => () => void;

/** The Steam window being followed, with everything attached to it. */
interface AttachedWindow {
  win: Window;
  focus: CardFocus;
  watcher: FocusWatcher;
  input: ShortcutInput;
}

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

function mountStyles(doc: Document): HTMLElement {
  const compiledStyles = buildPreviewStyles(buildSplitActiveCss());
  let styleEl = doc.getElementById(PREVIEW_STYLE_ELEMENT_ID);
  if (!styleEl) {
    styleEl = doc.createElement("style");
    styleEl.id = PREVIEW_STYLE_ELEMENT_ID;
    doc.head.appendChild(styleEl);
  }
  if (styleEl.textContent !== compiledStyles) styleEl.textContent = compiledStyles;
  return styleEl;
}

function mountPortalRoot(doc: Document): HTMLElement {
  let rootEl = doc.getElementById(PORTAL_ROOT_ID);
  if (!rootEl) {
    rootEl = doc.createElement("div");
    rootEl.id = PORTAL_ROOT_ID;
    doc.body.appendChild(rootEl);
  }
  return rootEl;
}

/**
 * Owns the inspector's state: which game is open, and when it opens, switches and closes.
 * The parts in `controller/` handle Steam's focus, input, layout and data loading.
 */
class PreviewController {
  private started = false;
  private state = initialOverlayState();
  private listeners: Set<OverlayListener> = new Set();
  private sessionPage: ReturnType<typeof getPreviewPage> = null;
  private candidateEl: HTMLElement | null = null;
  private currentFocusedMatch: FoundCardMatch | null = null;

  private attached: AttachedWindow | null = null;
  private readonly windowCleanups: Array<() => void> = [];
  private readonly layout = new SplitLayout(PORTAL_ROOT_ID);
  private readonly loader = new PreviewLoader({
    getState: () => this.state,
    setState: (patch) => this.setState(patch),
    openPreview: (patch) => {
      this.clearTrailerTimer();
      this.setState(patch);
      this.scheduleTrailer();
    },
  });

  private trailerTimerId: number | null = null;
  private stickySwitchTimerId: number | null = null;
  private testTimerId: number | null = null;
  private spPollTimerId: number | null = null;
  private fallbackTimerId: number | null = null;
  private settingsUnsub: (() => void) | null = null;
  private fallbackUnmount: (() => void) | null = null;
  private mountFallbackFn: FallbackMountFn | null = null;
  private mutedBeforeMenu: { prev: boolean | null } | null = null;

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
      this.loader.targetChanged();
      if (!("activeTrailerFailed" in patch)) patch.activeTrailerFailed = false;
    }
    if (patch.sessionOpen === false) {
      this.sessionPage = null;
      this.mutedBeforeMenu = null;
      this.clearTrailerTimer();
      patch.deferTrailer = false;
      patch.cachedHeader = null;
      patch.menuOpen = false;
      patch.activeTrailerFailed = false;
    }
    const menuChanged = "menuOpen" in patch && patch.menuOpen !== this.state.menuOpen;
    this.state = { ...this.state, ...patch };
    if (menuChanged) this.syncMenuLayer();
    if (layoutChanged || "activeTarget" in patch || "focusedPrompt" in patch ||
        "viewport" in patch || "settings" in patch || "portalContainer" in patch) {
      this.state = { ...this.state, ...this.layout.sync(this.state, this.started) };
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

  // ---- Lifecycle ----

  start(mountFallback?: FallbackMountFn): void {
    if (this.started) return;
    this.started = true;
    this.mountFallbackFn = mountFallback ?? null;

    diagnosticsStore.update({
      lastState: "controller-started",
      lastError: null,
    });

    void settingsStore.init();
    this.settingsUnsub = settingsStore.subscribe((next) => this.applySettings(next));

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

  private applySettings(next: PluginSettings): void {
    const previous = this.state.settings;
    const resetMedia = next.playbackMode !== previous.playbackMode || next.reduceMotion !== previous.reduceMotion;
    if (resetMedia) this.clearTrailerTimer();
    this.setState({
      settings: next,
      ...(resetMedia && { activeMediaCycleIndex: 0, deferTrailer: false, activeTrailerFailed: false }),
    });
    this.attached?.watcher.settingsChanged();
    this.loader.settingsChanged(previous, next);
    if (!next.enabled) this.dismissPreview("disabled");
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

  // ---- Steam's window ----

  /**
   * Steam can replace its window during startup and whenever Big Picture is closed and
   * reopened, so keep following it instead of attaching once.
   */
  private beginSPAttachLoop(): void {
    const syncWindow = () => {
      if (!this.started) return;
      if (this.attached) {
        const { win } = this.attached;
        // Overlay windows can take focus temporarily, so keep a window that is still usable.
        const root = this.state.portalContainer;
        if (!win.closed && root?.isConnected && root.ownerDocument === win.document) return;
        this.detachFromSPWindow();
      }
      const resolved = resolveSPWindow();
      if (resolved) this.attachToSPWindow(resolved);
      else diagnosticsStore.update({ lastState: "waiting-for-sp-window" });
    };

    syncWindow();
    this.spPollTimerId = window.setInterval(syncWindow, WINDOW_CHECK_MS);
  }

  private attachToSPWindow(win: Window): void {
    const doc = win.document;
    if (!doc || !doc.head || !doc.body) return;

    this.layout.attach(win, () => this.attached?.watcher.layoutChanged());
    this.setState({ offline: win.navigator?.onLine === false });
    diagnosticsStore.update({
      spConnected: true,
      windowTitle: doc.title || "SP",
      lastState: "attached",
    });

    const styleEl = mountStyles(doc);
    const root = mountPortalRoot(doc);
    this.updateViewport(win);
    this.setState({ portalContainer: root });
    this.scheduleFallbackMount(root);

    const focus = new CardFocus(win, root, () => this.state);
    const watcher = this.createFocusWatcher(win, root, focus);
    const input = this.createShortcutInput(win, root, focus);
    this.attached = { win, focus, watcher, input };

    const syncConnection = () => this.syncConnection(win);
    this.windowCleanups.push(
      () => watcher.stop(),
      () => input.stop(),
      listen(win, "offline", syncConnection),
      listen(win, "online", syncConnection),
      listen(win, "blur", () => this.handleBlur()),
      listen(win, "resize", () => this.updateViewport(win)),
      () => this.layout.detach(),
      () => styleEl.remove(),
      () => root.remove(),
    );
    input.start();
    watcher.start();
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
    runAll(this.windowCleanups);

    this.attached = null;
    this.candidateEl = null;
    this.currentFocusedMatch = null;
    this.setState({ ...CLOSED_PREVIEW, portalContainer: null, keyboardActive: false });
    diagnosticsStore.update({
      spConnected: false,
      renderMode: diagnosticsStore.getSnapshot().hostMounted ? "global" : "none",
    });
  }

  private createFocusWatcher(win: Window, root: HTMLElement, focus: CardFocus): FocusWatcher {
    return new FocusWatcher(win, root, this.layout, {
      getState: () => this.state,
      getFocusedCard: () => this.currentFocusedMatch?.element ?? null,
      onFocusIn: () => this.clearMouseCard(),
      onNavigationSource: (source) => {
        if (source === MOUSE && !focus.hasMouseCard) focus.selectWithMouse(this.currentFocusedMatch);
        this.setKeyboardActive(source === KEYBOARD_SIMULATOR || source === MOUSE);
      },
      updateSelection: () => this.updateSelection(),
      refreshLayout: () => this.setState({}, true),
    });
  }

  private createShortcutInput(win: Window, root: HTMLElement, focus: CardFocus): ShortcutInput {
    const routeAllowed = () => isPreviewAllowedOnRoute(getCurrentPathname(win), this.state.settings);
    return new ShortcutInput(win, root, {
      getState: () => this.state,
      routeAllowed,
      shortcutsAllowed: () => !this.state.menuOpen && routeAllowed() && !hasBlockingModalOrMenu(win.document),
      setKeyboardActive: (active) => this.setKeyboardActive(active),
      requestUpdate: () => this.attached?.watcher.requestUpdate(),
      onHover: (match) => {
        focus.selectWithMouse(match);
        this.setKeyboardActive(true);
        this.updateSelection(match);
      },
      onPointerEnd: () => this.clearMouseCard(),
      togglePreview: (promptedAppId) => this.togglePreview(promptedAppId),
      cycleMedia: () => this.cycleActiveMedia(),
      toggleMute: () => this.toggleActiveTrailerMute(),
      scrollDetails: (options) => this.scrollActiveDetails(options),
      dismiss: () => this.dismissPreview("dismissed-input", true),
    });
  }

  /**
   * If routerHook.addGlobalComponent doesn't mount LibraryPreviewHost in time, render directly
   * into the portal root inside Steam's window.
   */
  private scheduleFallbackMount(root: HTMLElement): void {
    this.fallbackTimerId = window.setTimeout(() => {
      this.fallbackTimerId = null;
      if (!this.started || diagnosticsStore.getSnapshot().hostMounted ||
          this.fallbackUnmount || !this.mountFallbackFn) return;
      try {
        this.fallbackUnmount = this.mountFallbackFn(root);
        diagnosticsStore.update({ renderMode: "fallback" });
      } catch (err) {
        diagnosticsStore.update({
          lastError: `fallback-mount: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }, FALLBACK_MOUNT_MS);
  }

  private updateViewport(win: Window): void {
    const width = win.innerWidth || 1280;
    const height = win.innerHeight || 800;
    if (width === this.state.viewport.width && height === this.state.viewport.height) return;
    this.layout.invalidate();
    this.setState({ viewport: { width, height } });
  }

  private syncConnection(win: Window): void {
    const offline = win.navigator?.onLine === false;
    if (offline === this.state.offline) return;
    this.setState({ offline });
    if (!offline) void this.retryAfterReconnect();
  }

  /** The backend keeps failures for a minute. Retry them now, then reload the open preview. */
  private async retryAfterReconnect(): Promise<void> {
    // Clear only after the backend has heard: a lookup in between would get its saved failure.
    await notifyConnectionRestored().catch(() => undefined);
    // A second disconnect may already have started a cache-only preview.
    if (this.state.offline) return;
    this.clearMemoryCache();
    const target = this.state.activeTarget;
    if (target) void this.loader.load(target, true);
  }

  private handleBlur(): void {
    this.clearMouseCard();
    this.currentFocusedMatch = null;
    if (this.state.sessionOpen || this.state.focusedPrompt) this.dismissPreview("window-blur");
  }

  // ---- Choosing and opening a game ----

  private clearMouseCard(): void {
    this.attached?.input.cancelHover();
    this.attached?.focus.clearMouseCard();
  }

  private setKeyboardActive(keyboardActive: boolean): void {
    if (this.state.keyboardActive !== keyboardActive) this.setState({ keyboardActive });
  }

  /** Returns whether the preview opened or closed. */
  private togglePreview(promptedAppId?: number): boolean {
    if (this.state.activeTarget || this.state.sessionOpen) {
      this.dismissPreview("user-toggled-off", true);
      return true;
    }
    const match = this.attached?.focus.resolve();
    if (!match || (promptedAppId !== undefined && match.appId !== promptedAppId)) return false;
    this.clearStickyTimers();
    this.activateCard(match, { preserveMute: false });
    return this.state.sessionOpen;
  }

  /**
   * Bring the prompt or open preview in line with Steam's current page, menus and focused card.
   * `settled` is a card that has stayed selected long enough to switch to.
   */
  private updateSelection(settled?: FoundCardMatch): void {
    if (!this.attached) return;
    const { win, focus, watcher } = this.attached;
    const { settings, sessionOpen, activeTarget, focusedPrompt } = this.state;
    if (!settings.enabled) {
      this.clearMouseCard();
      watcher.observe(false);
      return;
    }
    const pathname = getCurrentPathname(win);
    const routeAllowed = isPreviewAllowedOnRoute(pathname, settings);
    if (this.dismissOnPageChange(pathname)) {
      watcher.observe(routeAllowed && settings.showTriggerPrompt);
      return;
    }
    const sideMenu = isSideMenuOpen();
    if (diagnosticsStore.observing) {
      diagnosticsStore.update({ route: pathname || "(root)", routeAllowed, sideMenuOpen: sideMenu });
    }

    // The shortcut resolves its own target, so hidden prompts require no polling.
    const track = sessionOpen || settings.showTriggerPrompt || diagnosticsStore.observing;
    watcher.observe(routeAllowed && track);
    const overlay = routeAllowed && !sideMenu && track ? getSteamOverlay(win.document) : null;
    // Focus moves into Steam's context menu, so keep showing the same game until it closes,
    // muting trailer audio while the menu owns focus and restoring the prior mute choice after.
    if (overlay === "menu" && sessionOpen) {
      this.clearStickyTimers();
      this.scheduleTrailer();
      if (!this.state.menuOpen) {
        this.mutedBeforeMenu = { prev: this.state.activeTrailerMuted };
        this.setState({ menuOpen: true, activeTrailerMuted: true });
        diagnosticsStore.update({ lastState: "context-menu" });
      }
      return;
    }
    if (overlay !== "none") {
      this.clearMouseCard();
      this.currentFocusedMatch = null;
      if (this.candidateEl || activeTarget || focusedPrompt) {
        this.dismissPreview(!routeAllowed ? "blocked-route" : sideMenu ? "side-menu" : "idle");
      }
      return;
    }
    if (this.state.menuOpen) {
      const restored = this.mutedBeforeMenu;
      this.mutedBeforeMenu = null;
      this.setState({
        menuOpen: false,
        ...(restored ? { activeTrailerMuted: restored.prev } : {}),
      });
    }

    const match = focus.resolve();
    const previous = this.currentFocusedMatch;
    this.currentFocusedMatch = match;
    // Virtualised grids can reuse one DOM node for several different games.
    const unchanged = match !== null && previous?.element === match.element && previous.appId === match.appId;
    if (!match) this.handleNoCard(win.document);
    else if (sessionOpen) this.followCard(match, unchanged, settled);
    else this.promptForCard(match, unchanged);
  }

  private handleNoCard(doc: Document): void {
    const { sessionOpen, focusedPrompt } = this.state;
    this.clearStickyTimers();
    if (sessionOpen) this.scheduleTrailer();
    this.candidateEl = null;
    if (!sessionOpen && focusedPrompt) this.dismissPreview("idle");
    if (diagnosticsStore.observing) {
      const el = doc.activeElement !== doc.body ? doc.activeElement : getFocusedGamepadElement();
      if (el && isLikelyLibraryCardElement(el) && !extractAppIdFromCard(el)) {
        diagnosticsStore.update({ lastState: "card-found-no-appid" });
      }
    }
  }

  /** Offer to open the focused game. */
  private promptForCard({ element, appId }: FoundCardMatch, unchanged: boolean): void {
    const { settings, focusedPrompt } = this.state;
    if (unchanged && this.candidateEl === element &&
        Boolean(focusedPrompt) === settings.showTriggerPrompt) return;
    this.candidateEl = element;
    const title = getLocalAppTitle(appId);
    if (settings.showTriggerPrompt || focusedPrompt) {
      this.setState({ focusedPrompt: settings.showTriggerPrompt ? { appId, title } : null });
    }
    diagnosticsStore.update({ lastAppId: appId, lastTitle: title, lastState: "ready-for-shortcut" });
  }

  /** Switch the open preview to the focused game once browsing pauses on it. */
  private followCard(match: FoundCardMatch, unchanged: boolean, settled?: FoundCardMatch): void {
    const { element, appId } = match;
    const { activeTarget } = this.state;
    if (activeTarget?.element === element && activeTarget.appId === appId) {
      this.clearStickyTimers();
      this.candidateEl = element;
      this.scheduleTrailer();
      return;
    }
    if (settled?.element === element && settled.appId === appId) {
      this.clearTestTimer();
      this.activateCard(match, { preserveMute: true });
      return;
    }
    if (unchanged && this.stickySwitchTimerId !== null) return;
    this.clearTestTimer();
    this.clearStickyTimers();
    this.clearTrailerTimer();
    this.candidateEl = element;
    if (diagnosticsStore.observing) {
      diagnosticsStore.update({ lastAppId: appId, lastTitle: getLocalAppTitle(appId), lastState: "sticky-switching" });
    }
    this.stickySwitchTimerId = window.setTimeout(() => {
      this.stickySwitchTimerId = null;
      this.updateSelection(match);
    }, STICKY_SWITCH_DEBOUNCE_MS);
  }

  private activateCard({ element, appId }: FoundCardMatch, opts: { preserveMute: boolean }): void {
    if (!this.attached) return;
    const { win, focus, watcher } = this.attached;
    const { settings } = this.state;
    const route = getCurrentPathname(win);
    if (this.dismissOnPageChange(route)) return;
    if (
      !settings.enabled ||
      isSideMenuOpen() ||
      !isPreviewAllowedOnRoute(route, settings) ||
      hasBlockingModalOrMenu(win.document) ||
      !focus.isFocused(element)
    ) {
      diagnosticsStore.update({ lastState: "cancelled-before-show" });
      return;
    }

    const rect = toRectBox(element.getBoundingClientRect());
    if (rect.width <= 0 || rect.height <= 0) {
      diagnosticsStore.update({ lastState: "zero-rect" });
      return;
    }

    if (!this.state.sessionOpen) this.sessionPage = getPreviewPage(route);
    this.updateViewport(win);
    if (this.state.activeTarget?.element === element && this.state.activeTarget.appId === appId) return;

    const cardImgEl =
      typeof element.querySelector === "function" ? element.querySelector("img") : null;
    const cardImageUrl =
      cardImgEl?.getAttribute("src") || cardImgEl?.currentSrc || null;

    const target: CardTarget = { appId, element, rect, cardImageUrl };
    this.candidateEl = element;
    this.currentFocusedMatch = { element, appId };
    watcher.observe(true);
    void this.loader.load(target, opts.preserveMute);
  }

  // ---- Closing ----

  private dismissOnPageChange(pathname: string): boolean {
    if (!this.state.sessionOpen || !pathname) return false;
    if (this.sessionPage === getPreviewPage(pathname)) return false;
    this.currentFocusedMatch = null;
    this.dismissPreview("page-changed");
    return true;
  }

  private dismissPreview(reason = "idle", preservePrompt = false): void {
    this.clearStickyTimers();
    this.clearTestTimer();
    this.candidateEl = null;

    const focusedPrompt =
      preservePrompt &&
      this.state.settings.showTriggerPrompt &&
      this.currentFocusedMatch
        ? {
            appId: this.currentFocusedMatch.appId,
            title: getLocalAppTitle(this.currentFocusedMatch.appId),
          }
        : null;

    this.setState({ ...CLOSED_PREVIEW, focusedPrompt });
    diagnosticsStore.update({ lastState: reason });
  }

  /** The inspector could not be drawn. Close it, or the library stays narrowed beside a gap. */
  closeAfterRenderError(error: unknown): void {
    diagnosticsStore.update({
      lastError: `Render error: ${error instanceof Error ? error.message : String(error)}`,
    });
    this.dismissPreview("render-error", true);
  }

  // ---- Media, caches and timers ----

  setTrailerFailed(failed: boolean): void {
    if (!this.state.activeTarget || this.state.activeTrailerFailed === failed) return;
    this.setState({ activeTrailerFailed: failed });
  }

  private scrollActiveDetails(options: { delta?: number; page?: number }): void {
    const win = this.attached?.win;
    if (!win || !this.state.activeTarget || this.state.menuOpen) return;
    this.clearTestTimer();
    try {
      const CustomEvt = (win as Window & { CustomEvent?: typeof CustomEvent }).CustomEvent ?? CustomEvent;
      win.dispatchEvent(new CustomEvt(DETAILS_SCROLL_EVENT, { detail: options }));
    } catch {
      // Ignore synthetic windows without CustomEvent support
    }
  }

  private toggleActiveTrailerMute(): void {
    if (!this.state.activeTarget) return;
    this.clearTestTimer();
    const currentMuted =
      this.state.activeTrailerMuted ?? this.state.settings.muteTrailer;
    this.setState({ activeTrailerMuted: !currentMuted });
  }

  private cycleActiveMedia(): void {
    if (!this.state.activeTarget) return;
    this.clearTestTimer();
    this.clearTrailerTimer();
    this.setState({
      deferTrailer: false,
      activeTrailerFailed: false,
      activeMediaCycleIndex: this.state.activeMediaCycleIndex + 1,
    });
  }

  clearMemoryCache(): void {
    this.loader.clear();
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

  // ---- Test preview ----

  /**
   * Close QAM and display a 6-second test preview using real backend data.
   * Any user interaction cancels the auto-close timer so it becomes an ordinary session.
   * Returns an immediate error message when prerequisites are not met, or null if started.
   */
  triggerTestPreview(onResult?: (feedback: string | null) => void): string | null {
    if (!this.state.settings.enabled) {
      diagnosticsStore.update({ lastState: "test-disabled" });
      return "Enable Library Preview first.";
    }
    const spWin = this.attached?.win || resolveSPWindow();
    if (!spWin || !spWin.document?.body) {
      diagnosticsStore.update({ lastState: "test-failed-no-sp" });
      return "Open Home or Library in Gaming Mode first.";
    }

    if (this.state.portalContainer === null) {
      this.attachToSPWindow(spWin);
    }

    const page = getCurrentPathname(spWin);
    if (!isPreviewAllowedOnRoute(page, this.state.settings)) {
      diagnosticsStore.update({ lastState: "test-blocked-route" });
      return "Switch to an enabled Home or Library page, then try again.";
    }

    closeSideMenusSafe();
    this.clearTestTimer();
    // Steam restores card focus asynchronously after closing Quick Access.
    const deadline = Date.now() + 1500;
    const tryOpen = () => {
      this.testTimerId = null;
      if (getCurrentPathname(spWin) !== page ||
          !isPreviewAllowedOnRoute(page, this.state.settings)) {
        onResult?.("Left the Home or Library page before Preview could open.");
        return;
      }
      if (this.openFocusedCard()) {
        onResult?.(null);
        this.testTimerId = window.setTimeout(() => this.dismissPreview("test-finished"), TEST_PREVIEW_MS);
      } else if (Date.now() < deadline) {
        this.testTimerId = window.setTimeout(tryOpen, 100);
      } else {
        diagnosticsStore.update({
          lastState: "test-failed-no-focus",
          lastError: "Focus did not return to a game card after closing Quick Access.",
        });
        onResult?.("Couldn’t find a focused game card. Highlight a game and press your Preview button.");
      }
    };
    tryOpen();
    return null;
  }

  private openFocusedCard(): boolean {
    if (!this.attached || isSideMenuOpen() || hasBlockingModalOrMenu(this.attached.win.document)) return false;
    const match = this.attached.focus.resolve();
    if (!match) return false;
    this.activateCard(match, { preserveMute: false });
    return this.state.activeTarget?.element === match.element;
  }
}

export const previewController = new PreviewController();
