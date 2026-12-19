export type PlaybackMode = "automatic" | "on_demand" | "screenshots";
export type TrailerResolution = 360 | 480 | 720 | 1080;
export type HltbDisplayMode = "off" | "main" | "main_extra" | "completionist" | "all";
export type ToggleShortcutMode = "r3" | "l3" | "y";
export type ShortcutMode = "y" | "l3" | "r3" | "none";
export type MuteShortcutMode = ShortcutMode;

export interface PluginSettings {
  settingsVersion?: number;
  enabled: boolean;
  toggleShortcut: ToggleShortcutMode;
  mediaCycleShortcut: ShortcutMode;
  showTriggerPrompt: boolean;
  playbackMode: PlaybackMode;
  descriptionSpeed: number;
  reduceMotion: boolean;
  cacheLimitMB: number;
  muteTrailer: boolean;
  muteShortcut: MuteShortcutMode;
  screenshotSlideshow: boolean;
  trailerVolume: number;
  showOnHome: boolean;
  showOnLibrary: boolean;
  splitWidth: number;
  autoWidth: boolean;
  showDescription: boolean;
  showGenres: boolean;
  showAchievements: boolean;
  showMetacritic: boolean;
  showCompatibilityBadges: boolean;
  showLibraryStatus: boolean;
  showRecentReviews: boolean;
  showFeatures: boolean;
  showPublisher: boolean;
  showControlHints: boolean;
  maxResolution: TrailerResolution;
  hltbDisplay: HltbDisplayMode;
  /** Look up non-Steam shortcuts by their library name, which the user may have typed. */
  hltbNonSteam: boolean;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  settingsVersion: 5,
  enabled: true,
  toggleShortcut: "r3",
  mediaCycleShortcut: "l3",
  showTriggerPrompt: true,
  playbackMode: "automatic",
  descriptionSpeed: 18,
  reduceMotion: false,
  cacheLimitMB: 128,
  muteTrailer: true,
  muteShortcut: "y",
  screenshotSlideshow: true,
  trailerVolume: 0.35,
  showOnHome: true,
  showOnLibrary: true,
  splitWidth: 380,
  autoWidth: true,
  showDescription: true,
  showGenres: false,
  showAchievements: true,
  showMetacritic: true,
  showCompatibilityBadges: true,
  showLibraryStatus: true,
  showRecentReviews: true,
  showFeatures: true,
  showPublisher: true,
  showControlHints: true,
  maxResolution: 480,
  hltbDisplay: "main",
  hltbNonSteam: false,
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

export type PreviewExtraKind = "reviews" | "protondb" | "recent" | "deck";
export type PreviewExtra = Partial<Pick<GamePreviewData,
  "reviewScoreDesc" | "reviewPercent" | "totalReviews" | "deckCategory" |
  "protondbTier" | "reviewsReady" | "protondbReady" |
  "recentReviewPercent" | "recentReviewTotal" | "recentReady" |
  "deckNotes" | "deckReady"
>>;

/** One line of Valve's Steam Deck test results: `type` 1 is a note, 2 a blocker, 3 a caveat. */
export interface DeckNote {
  type: number;
  token: string;
}

export interface GamePreviewData {
  stale?: boolean;
  offline?: boolean;
  reviewsReady?: boolean;
  protondbReady?: boolean;
  recentReady?: boolean;
  deckReady?: boolean;
  appId: number;
  status: PreviewStatus;
  title: string | null;
  shortDescription: string;
  headerImage: string | null;
  genres: string[];
  releaseYear: string | null;
  /** Steam's release text, including approximate dates for upcoming games. */
  releaseDate?: string | null;
  metacriticScore: number | null;
  developers: string[];
  publishers?: string[];
  /** Steam store category IDs, such as 28 for full controller support. */
  categories?: number[];
  controllerSupport?: "full" | "partial" | null;
  dlcCount?: number;
  reviewScoreDesc: string | null;
  reviewPercent: number | null;
  totalReviews: number;
  recentReviewPercent?: number | null;
  recentReviewTotal?: number;
  deckCategory?: number;
  deckNotes?: DeckNote[];
  protondbTier?: string | null;
  trailer: TrailerInfo | null;
  trailers?: TrailerInfo[];
  screenshots: string[];
  cached: boolean;
}

export interface HltbData {
  /** "disabled" means the settings don't allow this lookup. */
  status: "ok" | "not_found" | "error" | "disabled";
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
  minutesPlayedTwoWeeks?: number;
  /** Unix seconds. */
  lastPlayedAt?: number;
  /** Unix seconds. */
  releaseDate?: number;
  storeCategories?: number[];
  /** Steam's enum: 1 partial, 2 full. */
  controllerSupport?: number;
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

export interface PositionedRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PreloadStatus {
  state: "idle" | "running" | "finished" | "stopped" | "rate_limited" | "error";
  total: number;
  processed: number;
  failed: number;
}

export interface CacheStats {
  preload: PreloadStatus;
  headers: number;
  entries: number;
  errors: number;
  sizeBytes: number;
}
