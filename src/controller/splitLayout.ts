import { diagnosticsStore } from "../diagnosticsStore";
import { resolveSplitWidth } from "../utils/positioning";
import {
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
  type SteamChromeClasses,
  type SteamChromeMetrics,
} from "../utils/splitHost";
import { runAll } from "./listen";
import type { PreviewOverlayState } from "./overlayState";

type ChromeState = Pick<
  PreviewOverlayState,
  "chromeHeaderHeight" | "chromeFooterHeight" | "footerHintsSlot"
>;

const DEFAULT_CHROME: ChromeState = {
  chromeHeaderHeight: 48,
  chromeFooterHeight: 48,
  footerHintsSlot: null,
};

/** Narrows Steam's library while the inspector is open, and measures Steam's header and footer. */
export class SplitLayout {
  private readonly portalRootId: string;
  private win: Window | null = null;
  // Steam can load a new document into the same window, so remember which one was changed.
  private docEl: HTMLElement | null = null;
  private splitClasses: string[] = [];
  private chromeClasses: SteamChromeClasses = {
    headerAnchorClasses: [],
    footerClasses: [],
    quickAccessFooterClasses: [],
    footerSpacerClasses: [],
    footerLegendClasses: [],
  };
  private hostEl: HTMLElement | null = null;
  private headerEl: HTMLElement | null = null;
  private wasActive = false;
  private metrics: SteamChromeMetrics | null = null;
  private resize: ResizeObserver | null = null;

  constructor(portalRootId: string) {
    this.portalRootId = portalRootId;
  }

  attach(win: Window, onChromeResize: () => void): void {
    this.win = win;
    this.docEl = win.document.documentElement;
    this.splitClasses = resolveSteamSplitClasses();
    this.chromeClasses = resolveSteamChromeClasses();

    // Ignore the initial resize notification after observing an element.
    const Resize = win.document.defaultView?.ResizeObserver;
    if (!Resize) return;
    const sizes = new WeakMap<Element, DOMRectReadOnly>();
    this.resize = new Resize((entries) => {
      for (const { target, contentRect } of entries) {
        const old = sizes.get(target);
        sizes.set(target, contentRect);
        if (old && (old.width !== contentRect.width || old.height !== contentRect.height)) {
          onChromeResize();
        }
      }
    });
  }

  /** Put Steam's own layout back. */
  detach(): void {
    const { docEl, resize } = this;
    this.win = null;
    this.docEl = null;
    this.resize = null;
    this.metrics = null;
    this.wasActive = false;
    this.clearHost();
    this.clearHeader();
    diagnosticsStore.update({ splitHost: "none" });
    runAll([
      () => resize?.disconnect(),
      () => docEl?.classList.remove(SPLIT_ACTIVE_CLASS),
      () => docEl?.style.removeProperty(SPLIT_WIDTH_CSS_VAR),
    ]);
  }

  get measured(): boolean {
    return this.metrics !== null;
  }

  /** Steam can mount its header or footer after startup. */
  get missingChrome(): boolean {
    return this.metrics !== null && (!this.metrics.headerEl || !this.metrics.footerEl);
  }

  /** Measure Steam's header and footer again on the next sync. */
  invalidate(): void {
    this.metrics = null;
  }

  /** Whether a change to this element can move Steam's header or footer. */
  isAffectedBy(el: Element): boolean {
    const chrome = this.metrics;
    return chrome !== null && Boolean(
      chrome.footerEl?.contains(el) || chrome.headerEl === el ||
      chrome.footerEl?.isConnected === false || chrome.headerEl?.isConnected === false
    );
  }

  /** Apply the layout for this state and return the measurements to show it with. */
  sync(state: PreviewOverlayState, running: boolean): Partial<ChromeState> {
    const win = this.win;
    const doc = win?.document;
    const docEl = doc?.documentElement;
    if (!win || !doc || !docEl) {
      this.clearHost();
      this.clearHeader();
      this.wasActive = false;
      diagnosticsStore.update({ splitHost: "none" });
      return DEFAULT_CHROME;
    }

    const vw = win.innerWidth || state.viewport.width || 1280;
    const vh = win.innerHeight || state.viewport.height || 800;
    const enabled = running && state.settings.enabled;
    const shouldBeSplit = enabled && state.activeTarget !== null;

    this.measure(doc, vw, vh, enabled && (shouldBeSplit || state.focusedPrompt !== null));
    if (shouldBeSplit) this.narrow(doc, docEl, state, vw);
    else this.restore(docEl);

    return this.metrics ? {
      chromeHeaderHeight: this.metrics.headerHeight,
      chromeFooterHeight: this.metrics.footerHeight,
      footerHintsSlot: this.metrics.footerHintsSlot,
    } : { footerHintsSlot: null };
  }

  private measure(doc: Document, vw: number, vh: number, needed: boolean): void {
    if (!needed) {
      this.resize?.disconnect();
      this.metrics = null;
      return;
    }
    if (this.metrics && this.metrics.headerEl?.isConnected !== false &&
        this.metrics.footerEl?.isConnected !== false) return;

    this.metrics = resolveSteamChromeMetrics(doc, this.chromeClasses, vw, vh, this.portalRootId);
    const { headerEl, footerEl } = this.metrics;
    this.resize?.disconnect();
    if (headerEl) this.resize?.observe(headerEl);
    if (footerEl && this.resize) {
      this.resize.observe(footerEl);
      for (const child of Array.from(footerEl.children)) this.resize.observe(child);
    }
  }

  private restore(docEl: HTMLElement): void {
    this.clearHost();
    this.clearHeader();
    if (this.wasActive) {
      docEl.classList.remove(SPLIT_ACTIVE_CLASS);
      docEl.style.removeProperty(SPLIT_WIDTH_CSS_VAR);
      this.wasActive = false;
    }
    diagnosticsStore.update({ splitHost: "none" });
  }

  private narrow(doc: Document, docEl: HTMLElement, state: PreviewOverlayState, vw: number): void {
    const width = `${resolveSplitWidth(state.settings, vw)}px`;
    const targetEl = state.activeTarget?.element ?? null;
    let nextHost: HTMLElement | null = null;

    // Keep the existing host if it is still connected and contains the focused card
    if (this.hostEl?.isConnected && targetEl && targetEl !== doc.body && this.hostEl.contains(targetEl)) {
      nextHost = this.hostEl;
    } else if (targetEl) {
      nextHost = resolveSplitHostElement(targetEl, doc, this.splitClasses, vw, this.portalRootId);
    }

    let hostMode: "flow" | "abs" | null = null;
    if (nextHost !== this.hostEl) {
      this.clearHost();
      if (nextHost) {
        hostMode = classifySplitHostMode(nextHost, doc);
        nextHost.setAttribute(SPLIT_HOST_ATTR, hostMode);
        this.hostEl = nextHost;
      }
    } else if (this.hostEl) {
      hostMode = this.hostEl.getAttribute(SPLIT_HOST_ATTR) === "abs" ? "abs" : "flow";
    }

    // Unify Steam's top Header bar background across full viewport width
    const nextHeader = this.metrics?.headerEl ?? null;
    if (nextHeader !== this.headerEl) {
      this.clearHeader();
      if (nextHeader) {
        nextHeader.setAttribute(SPLIT_HEADER_ATTR, "1");
        this.headerEl = nextHeader;
      }
    }

    if (docEl.style.getPropertyValue(SPLIT_WIDTH_CSS_VAR) !== width) {
      docEl.style.setProperty(SPLIT_WIDTH_CSS_VAR, width);
    }
    if (!this.wasActive) docEl.classList.add(SPLIT_ACTIVE_CLASS);
    this.wasActive = true;
    if (diagnosticsStore.observing) {
      diagnosticsStore.update({ splitHost: describeSplitHost(this.hostEl, hostMode) });
    }
  }

  private clearHost(): void {
    try {
      this.hostEl?.removeAttribute(SPLIT_HOST_ATTR);
    } catch {
      // Ignore detached node
    }
    this.hostEl = null;
  }

  private clearHeader(): void {
    try {
      this.headerEl?.removeAttribute(SPLIT_HEADER_ATTR);
    } catch {
      // Ignore detached node
    }
    this.headerEl = null;
  }
}
