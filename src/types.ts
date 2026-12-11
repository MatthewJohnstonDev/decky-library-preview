export type TrailerResolution = 360 | 480 | 720 | 1080;
export type HltbDisplayMode = "off" | "main" | "main_extra" | "completionist" | "all";
export type TriggerMode = "hybrid" | "manual" | "auto";
export type CardPositionMode =
  | "split_right"
  | "dock_auto"
  | "dock_bottom"
  | "dock_top"
  | "beside_card"
  | "over_card"
  | "center"
  | "top_right"
  | "bottom_right"
  | "bottom_center";
export type CardHeightMode = "auto" | "manual";
export type ShortcutMode = "y" | "l3" | "r3" | "none";
export type MuteShortcutMode = ShortcutMode;

export interface PluginSettings {
  settingsVersion?: number;
  enabled: boolean;
  triggerMode: TriggerMode;
  toggleShortcut: ShortcutMode;
  mediaCycleShortcut: ShortcutMode;
  showTriggerPrompt: boolean;
  hoverDelayMs: number;
  autoPlayTrailer: boolean;
  waitForTrailerReady: boolean;
  muteTrailer: boolean;
  muteShortcut: MuteShortcutMode;
  screenshotSlideshow: boolean;
  trailerVolume: number;
  showOnHome: boolean;
  showOnLibrary: boolean;
  showOnWishlist: boolean;
  splitWidth: number;
  dockWidth: number;
  cardWidth: number;
  cardHeightMode: CardHeightMode;
  cardHeight: number;
  cardPosition: CardPositionMode;
  descriptionLines: number;
  dimBackground: boolean;
  showGenres: boolean;
  showAchievements: boolean;
  showMetacritic: boolean;
  showCompatibilityBadges: boolean;
  showLibraryStatus: boolean;
  showControlHints: boolean;
  triggerOnPointerHover: boolean;
  maxResolution: TrailerResolution;
  hltbDisplay: HltbDisplayMode;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  settingsVersion: 4,
  enabled: true,
  triggerMode: "manual",
  toggleShortcut: "r3",
  mediaCycleShortcut: "l3",
  showTriggerPrompt: true,
  hoverDelayMs: 1200,
  autoPlayTrailer: true,
  waitForTrailerReady: false,
  muteTrailer: true,
  muteShortcut: "y",
  screenshotSlideshow: true,
  trailerVolume: 0.35,
  showOnHome: true,
  showOnLibrary: true,
  showOnWishlist: true,
  splitWidth: 380,
  dockWidth: 840,
  cardWidth: 380,
  cardHeightMode: "auto",
  cardHeight: 440,
  cardPosition: "split_right",
  descriptionLines: 5,
  dimBackground: false,
  showGenres: false,
  showAchievements: true,
  showMetacritic: true,
  showCompatibilityBadges: true,
  showLibraryStatus: true,
  showControlHints: true,
  triggerOnPointerHover: true,
  maxResolution: 480,
  hltbDisplay: "main",
};

export interface TrailerInfo {
  name: string;
  thumbnail: string | null;
  hlsUrl: string | null;
  dashUrl: string | null;
  mp4Url: string | null;
  webmUrl: string | null;
}

export type PreviewStatus =
  | "ok"
  | "loading"
  | "not_found"
  | "non_steam"
  | "rate_limited"
  | "error"
  | "invalid_id";

export interface GamePreviewData {
  appId: number;
  status: PreviewStatus;
  title: string | null;
  shortDescription: string;
  headerImage: string | null;
  genres: string[];
  releaseYear: string | null;
  metacriticScore: number | null;
  developers: string[];
  reviewScoreDesc: string | null;
  reviewPercent: number | null;
  totalReviews: number;
  deckCategory?: number;
  protondbTier?: string | null;
  trailer: TrailerInfo | null;
  trailers?: TrailerInfo[];
  screenshots: string[];
  cached: boolean;
}

export interface HltbData {
  status: "ok" | "not_found" | "error";
  gameName: string | null;
  mainHours: number | null;
  mainExtraHours: number | null;
  completionistHours: number | null;
  allStylesHours: number | null;
  cached: boolean;
}

export interface AchievementProgress {
  achieved: number;
  total: number;
  percent: number;
}

export interface LocalAppOverview {
  appId: number;
  displayName: string;
  isNonSteam: boolean;
  isInstalled?: boolean;
  sizeOnDiskBytes?: number;
  minutesPlayedForever?: number;
  reviewScoreDesc: string | null;
  reviewPercent: number | null;
  deckCategory?: number;
  artworkCandidates: string[];
}

export interface RectBox {
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface CardTarget {
  appId: number;
  element: HTMLElement;
  rect: RectBox;
  cardImageUrl?: string | null;
}

export interface FocusedCardPrompt {
  appId: number;
  title: string | null;
}

export type DockSide = "top" | "bottom";

export interface PositionedRect {
  left: number;
  top: number;
  width: number;
  height: number | null;
  maxHeight?: number;
  originX: "left" | "center" | "right";
  originY: "top" | "center" | "bottom";
  layoutMode: "split" | "docked" | "floating";
  dockSide?: DockSide;
}

export interface CacheStats {
  entries: number;
  errors: number;
  sizeBytes: number;
}
