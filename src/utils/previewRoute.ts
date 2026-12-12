import type { PluginSettings } from "../types";

// Library tabs can change the URL without leaving the browsing session.
export function getPreviewPage(pathname: string): "home" | "library" | null {
  const rawPath = pathname.split(/[?#]/, 1)[0].toLowerCase();
  const path = rawPath === "/" ? "/" : rawPath.replace(/\/+$/, "");
  if (path === "/" || path === "/home" || path === "/library/home") {
    return "home";
  }
  return /^\/library(?:\/(?:all|allcollections|installed|favorites|nonsteam|greatondeck|(?:collections?|section|tab)(?:\/[^/]+)?))?$/.test(path)
    ? "library" : null;
}

export function isPreviewAllowedOnRoute(
  pathname: string,
  settings: Pick<PluginSettings, "enabled" | "showOnHome" | "showOnLibrary">
): boolean {
  if (!settings.enabled) return false;
  const page = getPreviewPage(pathname);
  return page === "home" ? settings.showOnHome : page === "library" && settings.showOnLibrary;
}
