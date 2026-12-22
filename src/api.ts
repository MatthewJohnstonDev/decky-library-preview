import { call } from "@decky/api";
import type {
  CacheStats,
  GamePreviewData,
  HltbData,
  PluginSettings,
  PreviewExtra,
  PreviewExtraKind,
} from "./types";

export async function fetchSettings(): Promise<PluginSettings> {
  return call<[], PluginSettings>("get_settings");
}

export async function updateSettings(
  next: Partial<PluginSettings>
): Promise<PluginSettings> {
  const saved = await call<[new_settings: Partial<PluginSettings>], PluginSettings & { saveFailed?: boolean }>(
    "save_settings",
    next
  );
  if (saved.saveFailed) throw new Error("Could not persist Library Preview settings");
  return saved;
}

/** Retry lookups that failed while offline. Steam's rate limits still apply. */
export function notifyConnectionRestored(): Promise<void> {
  return call<[], void>("connection_restored");
}

export function fetchGamePreview(appId: number, allowStale = true, cacheOnly = false): Promise<GamePreviewData> {
  return call<[number, boolean, boolean], GamePreviewData>("get_preview_details", appId, allowStale, cacheOnly);
}

export function fetchHeader(appId: number, cacheOnly: boolean): Promise<string | null> {
  return call<[number, boolean], string | null>("get_header_art", appId, cacheOnly);
}

export function startPreload(ids: number[]): Promise<boolean> {
  return call<[number[]], boolean>("start_preload", ids);
}

export function stopPreload(): Promise<void> {
  return call<[], void>("stop_preload");
}

export function fetchPreviewExtra(appId: number, kind: PreviewExtraKind): Promise<PreviewExtra> {
  return call<[number, PreviewExtraKind], PreviewExtra>("get_preview_extra", appId, kind);
}

export async function fetchHltbTime(
  appId: number,
  gameName: string,
  cacheOnly = false
): Promise<HltbData> {
  return call<[number, string, boolean], HltbData>(
    "get_hltb_time",
    appId,
    gameName,
    cacheOnly
  );
}

export async function clearPreviewCache(): Promise<boolean> {
  return call<[], boolean>("clear_cache");
}

export async function fetchCacheStats(installedIds?: number[]): Promise<CacheStats> {
  if (installedIds && installedIds.length > 0) {
    return call<[number[]], CacheStats>("get_cache_stats", installedIds);
  }
  return call<[], CacheStats>("get_cache_stats");
}
