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
  return call<[new_settings: Partial<PluginSettings>], PluginSettings>(
    "save_settings",
    next
  );
}

export function fetchGamePreview(appId: number, allowStale = true): Promise<GamePreviewData> {
  return call<[number, boolean], GamePreviewData>("get_preview_details", appId, allowStale);
}

export function fetchPreviewExtra(appId: number, kind: PreviewExtraKind): Promise<PreviewExtra> {
  return call<[number, PreviewExtraKind], PreviewExtra>("get_preview_extra", appId, kind);
}

export async function fetchHltbTime(
  appId: number,
  gameName: string
): Promise<HltbData> {
  return call<[app_id: number, game_name: string], HltbData>(
    "get_hltb_time",
    appId,
    gameName
  );
}

export async function clearPreviewCache(): Promise<boolean> {
  return call<[], boolean>("clear_cache");
}

export async function fetchCacheStats(): Promise<CacheStats> {
  return call<[], CacheStats>("get_cache_stats");
}
