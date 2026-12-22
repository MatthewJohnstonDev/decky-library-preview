import { getFocusNavController } from "@decky/ui";
import { diagnosticsStore } from "../diagnosticsStore";
import { listen, runAll } from "./listen";
import type { PreviewOverlayState } from "./overlayState";
import type { SplitLayout } from "./splitLayout";

const WATCHDOG_MS = 450;
const IDLE_CHECK_MS = 1500;

interface FocusWatcherHost {
  getState(): PreviewOverlayState;
  /** The card found by the last update, whose own changes matter. */
  getFocusedCard(): HTMLElement | null;
  /** Steam focus moved, so a mouse selection no longer applies. */
  onFocusIn(): void;
  onNavigationSource(source: number): void;
  /** Look at the focused card again. */
  updateSelection(): void;
  /** Measure Steam's header and footer again and draw the result. */
  refreshLayout(): void;
}

/**
 * Notices when Steam's focus, page or layout may have changed, from whichever signals this client
 * offers, and asks for at most one update per frame.
 */
export class FocusWatcher {
  private readonly win: Window;
  private readonly root: HTMLElement;
  private readonly layout: SplitLayout;
  private readonly host: FocusWatcherHost;
  private readonly cleanups: Array<() => void> = [];
  private readonly observer: MutationObserver;
  private observing = false;
  private layoutDirty = false;
  private frameId: number | null = null;
  private lastIdleCheck = 0;

  constructor(win: Window, root: HTMLElement, layout: SplitLayout, host: FocusWatcherHost) {
    this.win = win;
    this.root = root;
    this.layout = layout;
    this.host = host;
    this.observer = new MutationObserver((mutations) => this.handleMutations(mutations));
  }

  start(): void {
    this.subscribeToSteamFocus();
    const { win } = this;
    const doc = win.document;
    const request = () => this.requestUpdate();
    const handleScroll = () => {
      if (this.host.getState().sessionOpen) this.requestUpdate();
    };
    const watchdogId = window.setInterval(() => this.checkMissedChanges(), WATCHDOG_MS);
    this.cleanups.push(
      () => window.clearInterval(watchdogId),
      listen(doc, "focusin", (evt) => {
        const target = evt.target as Node | null;
        if (target && this.root.contains(target)) return;
        this.host.onFocusIn();
        this.requestUpdate();
      }, { capture: true }),
      listen(doc, "scroll", handleScroll, { capture: true }),
      listen(doc, "wheel", handleScroll, { passive: true, capture: true }),
      listen(win, "hashchange", request),
      listen(win, "popstate", request),
    );
    this.requestUpdate();
  }

  stop(): void {
    if (this.frameId !== null) window.cancelAnimationFrame(this.frameId);
    this.frameId = null;
    this.observing = false;
    runAll([() => this.observer.disconnect(), ...this.cleanups.splice(0)]);
  }

  requestUpdate(): void {
    if (!this.host.getState().settings.enabled || this.frameId !== null) return;
    this.frameId = window.requestAnimationFrame(() => {
      this.frameId = null;
      this.takeLayoutChange();
      this.host.updateSelection();
      this.takeLayoutChange();
      const { menuOpen, activeTarget, focusedPrompt } = this.host.getState();
      if (!menuOpen && !this.layout.measured && (activeTarget || focusedPrompt)) {
        this.host.refreshLayout();
      }
    });
  }

  settingsChanged(): void {
    if (!this.host.getState().settings.enabled) this.observe(false);
    else this.requestUpdate();
  }

  layoutChanged(): void {
    this.layoutDirty = true;
    this.requestUpdate();
  }

  /** Follow changes to the page. Turned off whenever nothing is shown, to avoid needless work. */
  observe(enabled: boolean): void {
    if (this.observing === enabled) return;
    this.observing = enabled;
    if (!enabled) {
      this.observer.disconnect();
      return;
    }
    this.observer.observe(this.win.document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class", "data-appid", "data-app-id", "src"],
    });
  }

  private takeLayoutChange(): void {
    // Steam restyles its header while a context menu is open. Measure once it closes.
    if (!this.layoutDirty || this.host.getState().menuOpen) return;
    this.layoutDirty = false;
    this.layout.invalidate();
  }

  private subscribeToSteamFocus(): void {
    const keep = (sub?: { Unregister?: () => void }) => {
      if (typeof sub?.Unregister === "function") this.cleanups.push(() => sub.Unregister?.());
    };
    try {
      const focusNav = getFocusNavController();
      const contexts = new Set([
        focusNav?.GetActiveContext?.(),
        focusNav?.m_ActiveContext,
        focusNav?.m_LastActiveContext,
      ].filter(Boolean));
      for (const ctx of contexts) {
        keep(ctx?.FocusChangedCallbacks?.Register?.(() => this.requestUpdate()));
      }
    } catch {
      // Fallback to DOM observers
    }
    try {
      const source = getFocusNavController()?.NavigationSource;
      const update = (value?: { eActivationSourceType?: number }) => {
        if (typeof value?.eActivationSourceType === "number") {
          this.host.onNavigationSource(value.eActivationSourceType);
        }
      };
      update(source?.Value);
      keep(source?.Subscribe?.(update));
    } catch {
      // Older clients can still switch hints through DOM events.
    }
  }

  private handleMutations(mutations: MutationRecord[]): void {
    const { settings, sessionOpen, menuOpen } = this.host.getState();
    if (!settings.enabled) return;
    const { body, activeElement } = this.win.document;
    const card = this.host.getFocusedCard();
    let focusChanged = false;
    for (const m of mutations) {
      const el = m.target as Element;
      if (this.root.contains(el)) continue;
      if (this.layout.isAffectedBy(el)) this.layoutDirty = true;
      // Ignore unrelated list activity. A focused card can be recycled in place.
      const addedOverlay = m.type === "childList" && sessionOpen &&
        Array.from(m.addedNodes).some((node) => (node as Element).matches?.(
          '.gpfocus, [role="dialog"], .ModalOverlayContent, .FullModalOverlay'
        ));
      // While a context menu is open, any removal may be the menu closing.
      if (el === card || card?.contains(el) || card?.isConnected === false ||
          el.classList?.contains("gpfocus") || (el !== body && el === activeElement) ||
          (m.type === "childList" && (!card || menuOpen)) || addedOverlay) {
        focusChanged = true;
      }
      if (focusChanged && (this.layoutDirty || !this.layout.measured)) break;
    }
    if (focusChanged || this.layoutDirty) this.requestUpdate();
  }

  /**
   * Recover missed Steam focus events. A delayed header/footer mount can happen on startup, so
   * retry missing measurements at most once per idle check.
   */
  private checkMissedChanges(): void {
    const { settings, sessionOpen } = this.host.getState();
    if (!settings.enabled) return;
    if (!sessionOpen && !settings.showTriggerPrompt && !diagnosticsStore.observing && !this.observing) return;
    const now = Date.now();
    if (now - this.lastIdleCheck >= IDLE_CHECK_MS) {
      this.lastIdleCheck = now;
      if (this.layout.missingChrome) this.layoutDirty = true;
    } else if (!sessionOpen) {
      return;
    }
    this.requestUpdate();
  }
}
