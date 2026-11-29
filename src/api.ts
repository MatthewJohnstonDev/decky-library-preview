import { call } from "@decky/api";
import type {
  CacheStats,
  GamePreviewData,
  HltbData,
  PluginSettings,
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

export async function fetchGamePreview(appId: number): Promise<GamePreviewData> {
  return call<[app_id: number], GamePreviewData>("get_game_preview", appId);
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
