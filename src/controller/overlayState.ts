import {
  DEFAULT_SETTINGS,
  type CardTarget,
  type FocusedCardPrompt,
  type GamePreviewData,
  type HltbData,
  type LocalAppOverview,
  type PluginSettings,
  type ViewportSize,
} from "../types";
import type { FooterHintsSlot } from "../utils/splitHostCore";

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
  activeTrailerFailed: boolean;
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

/** What closing the inspector resets. */
export const CLOSED_PREVIEW = {
  activeTarget: null,
  activeStoreAppId: null,
  focusedPrompt: null,
  sessionOpen: false,
  activePreview: null,
  activeLocalOverview: null,
  activeHltb: null,
  activeTrailerMuted: null,
  activeTrailerFailed: false,
  activeMediaCycleIndex: 0,
} satisfies Partial<PreviewOverlayState>;

export function initialOverlayState(): PreviewOverlayState {
  return {
    ...CLOSED_PREVIEW,
    portalContainer: null,
    keyboardActive: false,
    menuOpen: false,
    deferTrailer: false,
    offline: false,
    cachedHeader: null,
    chromeHeaderHeight: 48,
    chromeFooterHeight: 48,
    footerHintsSlot: null,
    viewport: { width: 1280, height: 800 },
    settings: { ...DEFAULT_SETTINGS },
  };
}

/** What the controller's parts may read and change. */
export interface OverlayHost {
  getState(): PreviewOverlayState;
  setState(patch: Partial<PreviewOverlayState>): void;
}
