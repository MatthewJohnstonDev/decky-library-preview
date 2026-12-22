import {
  extractAppIdFromCard,
  findCardElementFromNode,
  type FoundCardMatch,
} from "../utils/appIdExtractor";
import { mediaState } from "../utils/media";
import { getShortcutButtonCode, getShortcutLabel, MEDIA_KEY, MUTE_KEY, PREVIEW_KEY } from "../utils/reviewHelpers";
import { isSideMenuOpen } from "../utils/steamClient";
import { listen, runAll } from "./listen";
import type { PreviewOverlayState } from "./overlayState";

// Steam's navigation sources. It also sends virtual gamepad events for keyboard input.
export const KEYBOARD_SIMULATOR = 2;
export const MOUSE = 3;
const HOVER_DEBOUNCE_MS = 180;

interface ShortcutHost {
  getState(): PreviewOverlayState;
  routeAllowed(): boolean;
  /** The page allows previews and no menu or dialog is in the way. */
  shortcutsAllowed(): boolean;
  setKeyboardActive(active: boolean): void;
  requestUpdate(): void;
  /** The pointer settled on a game. */
  onHover(match: FoundCardMatch): void;
  /** A D-pad, button or arrow press took over from the mouse. */
  onPointerEnd(): void;
  /** Returns whether anything changed. `promptedAppId` is the game the clicked hint was for. */
  togglePreview(promptedAppId?: number): boolean;
  cycleMedia(): void;
  toggleMute(): void;
  dismiss(): void;
}

function capture(evt: Event): void {
  evt.preventDefault();
  evt.stopPropagation();
}

function isTouch(evt: MouseEvent): boolean {
  return (evt as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } | null })
    .sourceCapabilities?.firesTouchEvents === true;
}

/** Turns controller, keyboard and mouse input into preview actions. */
export class ShortcutInput {
  private readonly win: Window;
  private readonly root: HTMLElement;
  private readonly host: ShortcutHost;
  private readonly cleanups: Array<() => void> = [];
  private hoverTimer: number | null = null;
  // Chromium sends mouseover when the grid scrolls or reflows under a still pointer, and for
  // touch taps. Only a real move counts as mouse use, until the next D-pad or button press.
  private pointerMoved = false;
  private lastPointer: { x: number; y: number } | null = null;

  constructor(win: Window, root: HTMLElement, host: ShortcutHost) {
    this.win = win;
    this.root = root;
    this.host = host;
  }

  start(): void {
    const { win, root } = this;
    const doc = win.document;
    const early = { capture: true };
    this.cleanups.push(
      listen<MouseEvent>(root, "click", (evt) => this.handleClick(evt), early),
      listen<MouseEvent>(doc, "mousemove", (evt) => this.handleMouseMove(evt), { passive: true, capture: true }),
      listen<MouseEvent>(doc, "mouseover", (evt) => this.handleMouseOver(evt), early),
      listen<KeyboardEvent>(doc, "keydown", (evt) => this.handleKeyDown(evt), early),
      listen<CustomEvent>(win, "vgp_onbuttondown", (evt) => this.handleButton(evt), early),
      listen<CustomEvent>(win, "vgp_ondirection", (evt) => this.handleDirection(evt), early),
    );
  }

  stop(): void {
    this.cancelHover();
    runAll(this.cleanups);
  }

  cancelHover(): void {
    if (this.hoverTimer !== null) window.clearTimeout(this.hoverTimer);
    this.hoverTimer = null;
  }

  private endPointerUse(): void {
    this.pointerMoved = false;
    this.host.onPointerEnd();
  }

  private handleMouseMove(evt: MouseEvent): void {
    const previous = this.lastPointer;
    this.lastPointer = { x: evt.screenX, y: evt.screenY };
    // The first event only gives a starting point, because it may follow a touch or a scroll.
    if (!isTouch(evt) && previous && (previous.x !== evt.screenX || previous.y !== evt.screenY)) {
      this.pointerMoved = true;
    }
  }

  private handleMouseOver(evt: MouseEvent): void {
    this.cancelHover();
    const target = evt.target as Element | null;
    const { settings, sessionOpen } = this.host.getState();
    if (!this.pointerMoved || isTouch(evt) || !target || !settings.enabled ||
        (!sessionOpen && !settings.showTriggerPrompt) ||
        this.root.contains(target) || !this.host.routeAllowed()) return;
    // Crossing another game on the way to a button should not change the selection.
    this.hoverTimer = window.setTimeout(() => {
      this.hoverTimer = null;
      const match = findCardElementFromNode(target);
      if (match && this.host.shortcutsAllowed()) this.host.onHover(match);
    }, HOVER_DEBOUNCE_MS);
  }

  private handleDirection(evt: CustomEvent<{ source?: number } | undefined>): void {
    this.endPointerUse();
    this.host.setKeyboardActive(evt?.detail?.source === KEYBOARD_SIMULATOR);
    this.host.requestUpdate();
  }

  private handleButton(evt: CustomEvent<{ button?: number; source?: number } | undefined>): void {
    const buttonCode = evt.detail?.button;
    if (typeof buttonCode !== "number") return;
    this.endPointerUse();
    this.host.setKeyboardActive(evt.detail?.source === KEYBOARD_SIMULATOR);

    const { settings, menuOpen } = this.host.getState();
    if (!settings.enabled || menuOpen || isSideMenuOpen()) return;
    if (buttonCode === getShortcutButtonCode(settings.toggleShortcut)) this.togglePreview(evt);
    else this.handleMedia(evt, buttonCode);
  }

  private handleKeyDown(evt: KeyboardEvent): void {
    if (evt.key === PREVIEW_KEY || evt.key === MEDIA_KEY || evt.key === MUTE_KEY) {
      const target = evt.target as HTMLElement | null;
      if (evt.defaultPrevented || evt.isComposing || evt.ctrlKey || evt.metaKey ||
          evt.altKey || evt.shiftKey || target?.isContentEditable ||
          target?.closest?.('input, textarea, select, [role="textbox"], [role="searchbox"]')) return;
      this.host.setKeyboardActive(true);
      if (evt.key !== PREVIEW_KEY) this.handleMedia(evt, evt.key, evt.repeat);
      else if (!evt.repeat) this.togglePreview(evt);
      return;
    }
    const { activeTarget, menuOpen } = this.host.getState();
    if (evt.key === "Escape" && activeTarget !== null && !menuOpen) {
      this.host.dismiss();
      return;
    }
    if (evt.key === "ArrowUp" || evt.key === "ArrowDown" || evt.key === "ArrowLeft" || evt.key === "ArrowRight") {
      this.endPointerUse();
      this.host.setKeyboardActive(true);
      this.host.requestUpdate();
    }
  }

  private handleClick(evt: MouseEvent): void {
    if (evt.button !== 0 || evt.defaultPrevented) return;
    const button = (evt.target as Element | null)?.closest<HTMLButtonElement>("button[data-dlp-action]");
    if (!button || button.disabled) return;
    const action = button.dataset.dlpAction;
    const { activeTarget, focusedPrompt } = this.host.getState();
    if (action === "preview" && !activeTarget && focusedPrompt) {
      this.togglePreview(evt, focusedPrompt.appId);
    } else if (action === "close" && activeTarget) {
      this.togglePreview(evt);
    } else if (action === "mute" || action === "cycle") {
      this.handleMedia(evt, action === "mute" ? MUTE_KEY : MEDIA_KEY);
    } else if (action === "open" && activeTarget && this.host.shortcutsAllowed()) {
      const { element, appId } = activeTarget;
      if (!element.isConnected || extractAppIdFromCard(element) !== appId) return;
      capture(evt);
      element.click();
    }
  }

  private togglePreview(evt: Event, promptedAppId?: number): void {
    if (this.host.shortcutsAllowed() && this.host.togglePreview(promptedAppId)) capture(evt);
  }

  private handleMedia(evt: Event, input: number | string, repeat = false): void {
    const { activeTarget, activePreview, settings, activeMediaCycleIndex, deferTrailer, offline } =
      this.host.getState();
    if (!activeTarget) return;
    const media = mediaState(activePreview, settings, activeMediaCycleIndex, deferTrailer, offline);
    const cycle = typeof input === "number"
      ? input === getShortcutButtonCode(media.cycle) : input === getShortcutLabel(media.cycle, MEDIA_KEY);
    const mute = typeof input === "number"
      ? input === getShortcutButtonCode(media.mute) : input === getShortcutLabel(media.mute, MUTE_KEY);
    if ((!cycle && !mute) || !this.host.shortcutsAllowed()) return;
    capture(evt);
    if (repeat) return;
    if (cycle) this.host.cycleMedia();
    else this.host.toggleMute();
  }
}
