import {
  fetchGamePreview,
  fetchHeader,
  fetchHltbTime,
  fetchPreviewExtra,
} from "../api";
import { diagnosticsStore } from "../diagnosticsStore";
import { settingsStore } from "../settingsStore";
import type {
  CardTarget,
  GamePreviewData,
  HltbData,
  PluginSettings,
  PreviewExtra,
  PreviewExtraKind,
} from "../types";
import { isNonSteamAppId } from "../utils/appIdExtractor";
import { getHeroicStoreAppId } from "../utils/heroicBridge";
import { AsyncLruCache } from "../utils/memoryCache";
import { getLocalAppOverview } from "../utils/steamClient";
import type { OverlayHost, PreviewOverlayState } from "./overlayState";

const MAX_MEMORY_CACHE = 80;
const MEMORY_TTL_MS = 30 * 60 * 1000;
const RETRY_MS = 2 * 60 * 1000;

interface LoaderHost extends OverlayHost {
  /** Show a new game, holding its trailer back until browsing settles. */
  openPreview(patch: Partial<PreviewOverlayState>): void;
}

/**
 * Loads everything the open inspector shows and keeps recent results in memory. Late answers are
 * dropped once another game is open or the cache has been cleared.
 */
export class PreviewLoader {
  private readonly host: LoaderHost;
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

  constructor(host: LoaderHost) {
    this.host = host;
  }

  private get state(): PreviewOverlayState {
    return this.host.getState();
  }

  private setState(patch: Partial<PreviewOverlayState>): void {
    this.host.setState(patch);
  }

  /** Stop waiting on behalf of the previous game. */
  targetChanged(): void {
    this.cancelHltbWait();
    this.cancelExtraWaits();
    this.hltbRequest = null;
  }

  /** Load details that a settings change has just allowed for the open game. */
  settingsChanged(previous: PluginSettings, next: PluginSettings): void {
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
  }

  clear(): void {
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

  async load(target: CardTarget, preserveMute: boolean): Promise<void> {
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
    this.host.openPreview({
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
}
