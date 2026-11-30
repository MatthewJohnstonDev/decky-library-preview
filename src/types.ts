export type TrailerResolution = 360 | 480 | 720 | 1080;
export type HltbDisplayMode = "off" | "main" | "main_extra" | "completionist" | "all";
export type CardPositionMode =
  | "over_card"
  | "center"
  | "top_right"
  | "bottom_right"
  | "bottom_center";
export type CardHeightMode = "auto" | "manual";
export type ActionShortcutMode = "x" | "y" | "start" | "r3" | "none";
export type MuteShortcutMode = "y" | "l3" | "r3" | "none";

export interface PluginSettings {
  enabled: boolean;
  hoverDelayMs: number;
  autoPlayTrailer: boolean;
  waitForTrailerReady: boolean;
  muteTrailer: boolean;
  muteShortcut: MuteShortcutMode;
  screenshotSlideshow: boolean;
  trailerVolume: number;
  showOnHome: boolean;
  showOnLibrary: boolean;
  cardWidth: number;
  cardHeightMode: CardHeightMode;
  cardHeight: number;
  cardPosition: CardPositionMode;
  descriptionLines: number;
  dimBackground: boolean;
  showActionButton: boolean;
  actionShortcut: ActionShortcutMode;
  showAchievements: boolean;
  showMetacritic: boolean;
  showCompatibilityBadges: boolean;
  triggerOnPointerHover: boolean;
  maxResolution: TrailerResolution;
  hltbDisplay: HltbDisplayMode;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  enabled: true,
  hoverDelayMs: 1500,
  autoPlayTrailer: true,
  waitForTrailerReady: true,
  muteTrailer: true,
  muteShortcut: "y",
  screenshotSlideshow: true,
  trailerVolume: 0.35,
  showOnHome: true,
  showOnLibrary: true,
  cardWidth: 380,
  cardHeightMode: "auto",
  cardHeight: 440,
  cardPosition: "over_card",
  descriptionLines: 3,
  dimBackground: false,
  showActionButton: true,
  actionShortcut: "x",
  showAchievements: true,
  showMetacritic: true,
  showCompatibilityBadges: true,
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
  gameId: string;
  displayName: string;
  isNonSteam: boolean;
  isInstalled: boolean;
  minutesPlayedForever: number;
  lastPlayedTimestamp: number | null;
  reviewScoreDesc: string | null;
  reviewPercent: number | null;
  sizeOnDiskBytes?: number;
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

export interface PositionedRect {
  left: number;
  top: number;
  width: number;
  height: number | null;
  maxHeight?: number;
  originX: "left" | "center" | "right";
  originY: "top" | "center" | "bottom";
}

export interface CacheStats {
  entries: number;
  errors: number;
  sizeBytes: number;
}
