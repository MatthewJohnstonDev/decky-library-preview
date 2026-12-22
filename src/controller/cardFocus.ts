import { diagnosticsStore } from "../diagnosticsStore";
import { findCardElementFromNode, type FoundCardMatch } from "../utils/appIdExtractor";
import { getCurrentPathname, getFocusedGamepadElement } from "../utils/steamClient";
import type { PreviewOverlayState } from "./overlayState";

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

/** Works out which game card is selected, by Steam's focus or by the mouse. */
export class CardFocus {
  private readonly win: Window;
  private readonly root: HTMLElement;
  private readonly getState: () => PreviewOverlayState;
  // Steam can clear focus as the mouse moves from a card to the footer.
  private mouseCard: FoundCardMatch | null = null;
  private mousePath = "";

  constructor(win: Window, root: HTMLElement, getState: () => PreviewOverlayState) {
    this.win = win;
    this.root = root;
    this.getState = getState;
  }

  selectWithMouse(match: FoundCardMatch | null): void {
    this.mouseCard = match;
    this.mousePath = getCurrentPathname(this.win);
  }

  get hasMouseCard(): boolean {
    return this.mouseCard !== null;
  }

  clearMouseCard(): void {
    this.mouseCard = null;
  }

  resolve(): FoundCardMatch | null {
    const { mouseCard } = this;
    if (mouseCard) {
      const match = this.mousePath === getCurrentPathname(this.win) && findCardElementFromNode(mouseCard.element);
      if (match && match.element === mouseCard.element && match.appId === mouseCard.appId) return match;
      this.mouseCard = null;
    }

    const doc = this.win.document;
    const activeEl = doc.activeElement !== doc.body ? doc.activeElement : null;
    if (activeEl) {
      const { activeTarget } = this.getState();
      if (this.root.contains(activeEl) && activeTarget) {
        return { element: activeTarget.element, appId: activeTarget.appId };
      }
      this.describe(activeEl);
      // A tab header can retain DOM focus while gamepad focus moves to the grid.
      // The card extractor excludes tab controls from each individual lookup.
      const fromActive = findCardElementFromNode(activeEl);
      if (fromActive) return fromActive;
    }

    const navEl = getFocusedGamepadElement();
    if (navEl) {
      if (!activeEl) this.describe(navEl);
      const fromNav = findCardElementFromNode(navEl);
      if (fromNav) return fromNav;
    }

    const focusedNodes = doc.querySelectorAll(".gpfocus");
    if (focusedNodes.length > 0) {
      if (!navEl && !activeEl) this.describe(focusedNodes[focusedNodes.length - 1]);
      for (let i = focusedNodes.length - 1; i >= 0; i -= 1) {
        const fromClass = findCardElementFromNode(focusedNodes[i]);
        if (fromClass) return fromClass;
      }
    } else if (!navEl && !activeEl) {
      diagnosticsStore.update({ focusedSummary: "none" });
    }
    return null;
  }

  isFocused(el: HTMLElement): boolean {
    if (!el.isConnected) return false;
    if (el === this.mouseCard?.element) return true;
    const activeEl = this.win.document.activeElement;
    if (activeEl && (activeEl === el || el.contains(activeEl))) return true;
    const navFocused = getFocusedGamepadElement();
    if (navFocused && (navFocused === el || el.contains(navFocused))) return true;
    return el.classList?.contains("gpfocus") || el.querySelector(".gpfocus") !== null;
  }

  private describe(el: Element): void {
    if (diagnosticsStore.observing) diagnosticsStore.update({ focusedSummary: summarizeElement(el) });
  }
}
