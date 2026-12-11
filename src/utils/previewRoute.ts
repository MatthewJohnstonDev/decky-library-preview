import type { PluginSettings } from "../types";

export function isPreviewAllowedOnRoute(
  pathname: string,
  settings: Pick<PluginSettings, "enabled" | "showOnHome" | "showOnLibrary">
): boolean {
  if (!settings.enabled) return false;
  const rawPath = pathname.split(/[?#]/, 1)[0].toLowerCase();
  const path = rawPath === "/" ? "/" : rawPath.replace(/\/+$/, "");
  if (path === "/" || path === "/home" || path === "/library/home") {
    return settings.showOnHome;
  }
  return settings.showOnLibrary &&
    /^\/library(?:\/(?:all|allcollections|installed|favorites|nonsteam|greatondeck|(?:collections?|section)(?:\/[^/]+)?))?$/.test(path);
}
