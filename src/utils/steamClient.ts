import {
  findSP,
  gamepadContextMenuClasses,
  getFocusNavController,
  Navigation,
  Router,
} from "@decky/ui";
import type { AchievementProgress, LocalAppOverview } from "../types";
import { isNonSteamAppId } from "./appIdExtractor";
import { computeAchievementProgress, mapSteamReviewScoreToDesc } from "./reviewHelpers";
import { sanitizeClassTokens } from "./splitHostCore";
import { findBlockingOverlay, findOpenContextMenu, layerBelow } from "./steamOverlay";

export {
  formatReviewCount,
  getReviewSentiment,
  mapSteamReviewScoreToDesc,
  type ReviewSentiment,
} from "./reviewHelpers";

function getWindowStore(): any {
  try {
    const steamUIStore = (globalThis as unknown as { SteamUIStore?: any }).SteamUIStore;
    if (steamUIStore?.WindowStore) {
      return steamUIStore.WindowStore;
    }
    const routerAny = Router as unknown as { WindowStore?: any };
    if (routerAny?.WindowStore) {
      return routerAny.WindowStore;
    }
  } catch {
    // Ignore
  }
  return null;
}

function getMainWindowInstance(): any {
  try {
    const windowStore = getWindowStore();
    if (windowStore?.GamepadUIMainWindowInstance) {
      return windowStore.GamepadUIMainWindowInstance;
    }
    const windows = windowStore?.SteamUIWindows;
    if (Array.isArray(windows)) {
      const mainWin =
        windows.find((w: any) => w?.IsMainGamepadUIWindow?.()) ||
        windows.find((w: any) => w?.BrowserWindow?.document?.title === "SP") ||
        windows.find(
          (w: any) =>
            w?.BrowserWindow?.document?.title &&
            w.BrowserWindow.document.title !== "SharedJSContext"
        );
      if (mainWin) return mainWin;
    }

    const steamUIStore = (globalThis as unknown as { SteamUIStore?: any }).SteamUIStore;
    if (steamUIStore?.GetFocusedWindowInstance) {
      return steamUIStore.GetFocusedWindowInstance();
    }
  } catch {
    // Ignore store access errors
  }
  return null;
}

function getGamepadWindow(inst: any): Window | null {
  // Newer clients also list the desktop window here. It never receives gamepad UI events.
  if (inst?.IsDesktopUIWindow?.()) return null;
  const win = inst?.BrowserWindow || inst?.m_BrowserWindow;
  return win && !win.closed && win.document?.body ? win : null;
}

/**
 * Safely resolve the Steam Big Picture (SP) main window, returning null if it hasn't mounted yet.
 */
export function resolveSPWindow(fallbackDoc?: Document | null): Window | null {
  try {
    const browserWin = getGamepadWindow(getMainWindowInstance());
    if (browserWin) return browserWin;
  } catch {
    // Fallback below
  }

  try {
    const windowStore = getWindowStore();
    const windows = windowStore?.SteamUIWindows;
    if (Array.isArray(windows)) {
      for (const winInst of windows) {
        const bw = getGamepadWindow(winInst);
        if (bw && bw.document.title !== "SharedJSContext") {
          return bw;
        }
      }
    }
  } catch {
    // Fallback below
  }

  try {
    const sp = findSP();
    if (sp && !sp.closed && sp.document?.body) {
      return sp;
    }
  } catch {
    // Fallback below
  }

  if (
    fallbackDoc &&
    fallbackDoc.defaultView &&
    fallbackDoc.title !== "SharedJSContext" &&
    fallbackDoc.body
  ) {
    return fallbackDoc.defaultView;
  }

  return null;
}

/**
 * Check if Steam's Quick Access Menu or Main Left Menu is currently open.
 */
export function isSideMenuOpen(): boolean {
  try {
    const mainWinInst = getMainWindowInstance();
    if (mainWinInst?.MenuStore?.IsAnySideMenuVisible?.()) {
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

/**
 * Close Steam's side menus (used by the QAM "Test Preview Now" button).
 */
export function closeSideMenusSafe(): void {
  try {
    Navigation?.CloseSideMenus?.();
  } catch {
    // Ignore
  }
  try {
    getMainWindowInstance()?.MenuStore?.CloseSideMenus?.();
  } catch {
    // Ignore
  }
}

/**
 * Get the currently focused Element directly from Steam's FocusNavController.
 */
export function getFocusedGamepadElement(): Element | null {
  try {
    const focusNav = getFocusNavController();
    const ctx =
      focusNav?.GetActiveContext?.() ||
      focusNav?.m_ActiveContext ||
      focusNav?.m_LastActiveContext;
    const activeTree =
      ctx?.FindNavTreeInFocusedWindow?.() ||
      ctx?.m_LastActiveFocusNavTree ||
      ctx?.m_LastActiveNavTree;
    const node = activeTree?.GetLastFocusedNode?.() || activeTree?.m_lastFocusNode;
    return node?.Element || node?.m_element || null;
  } catch {
    return null;
  }
}

export function installedGameIds(): number[] {
  const apps = globalThis.appStore?.allApps ?? [];
  return Array.from(new Set(apps.filter(app =>
    app.app_type === 1 && app.appid > 0 && !isNonSteamAppId(app.appid) &&
    !app.BIsModOrShortcut?.() &&
    (app.local_per_client_data ?? app.GetPerClientData?.("local"))?.installed
  ).map(app => app.appid)));
}

function lookupApp(appId: number) {
  const store = (globalThis as unknown as { appStore?: any }).appStore;
  const overview = store?.GetAppOverviewByAppID?.(appId) ??
    store?.GetAppOverviewByGameID?.(String(appId));
  const displayName = String(overview?.display_name || overview?.strDisplayName || "").trim();
  return { store, overview, displayName };
}

// Footer prompts only need the name. Artwork and client data wait for activation.
export function getLocalAppTitle(appId: number): string | null {
  try {
    return lookupApp(appId).displayName || null;
  } catch {
    return null;
  }
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function getLocalAppOverview(appId: number): LocalAppOverview | null {
  try {
    const { store, overview, displayName } = lookupApp(appId);
    if (!overview) return null;
    const isNonSteam =
      Boolean(overview.BIsShortcut?.() || overview.BIsModOrShortcut?.()) ||
      isNonSteamAppId(appId);

    const rawScore = Number(
      overview.review_score_without_bombs || overview.review_score_with_bombs || 0
    );
    const rawPercent = Number(
      overview.review_percentage_without_bombs || overview.review_percentage_with_bombs || 0
    );
    const reviewScoreDesc = mapSteamReviewScoreToDesc(rawScore);
    const reviewPercent =
      reviewScoreDesc && Number.isFinite(rawPercent) && rawPercent > 0
        ? Math.round(rawPercent)
        : null;

    const artworkSet = new Set<string>();
    const addArt = (val: unknown) => {
      if (typeof val === "string" && val.length > 0) {
        artworkSet.add(val);
      } else if (Array.isArray(val)) {
        for (const entry of val) {
          if (typeof entry === "string" && entry.length > 0) {
            artworkSet.add(entry);
          }
        }
      }
    };

    addArt(store.GetCustomHeroImageURLs?.(overview));
    addArt(store.GetCustomImageURLs?.(overview, "hero"));
    addArt(store.GetCustomLandcapeImageURLs?.(overview));

    if (isNonSteam) {
      addArt(`https://steamloopback.host/customimages/${appId}_hero.png`);
      addArt(`https://steamloopback.host/customimages/${appId}_hero.jpg`);
      addArt(`https://steamloopback.host/customimages/${appId}_hero.webp`);
      addArt(`https://steamloopback.host/customimages/${appId}.png`);
      addArt(`https://steamloopback.host/customimages/${appId}.jpg`);
      addArt(`https://steamloopback.host/customimages/${appId}p.png`);
      addArt(`https://steamloopback.host/customimages/${appId}p.jpg`);
    }

    addArt(store.GetCustomVerticalCapsuleURLs?.(overview));
    addArt(store.GetVerticalCapsuleURLForApp?.(overview));
    addArt(store.GetCachedVerticalCapsuleURL?.(overview));

    const deckCatRaw = Number(
      overview.steam_deck_compat_category || overview.steam_os_compat_category || 0
    );
    const deckCategory = Number.isFinite(deckCatRaw) && deckCatRaw > 0 ? deckCatRaw : 0;

    const perClient = overview.local_per_client_data ?? overview.GetPerClientData?.("local");
    const isInstalled = perClient?.installed === true;
    const sizeRaw = Number(overview.size_on_disk ?? perClient?.bytes_total ?? 0);
    const sizeOnDiskBytes = Number.isFinite(sizeRaw) && sizeRaw > 0 ? sizeRaw : 0;
    const minutesRaw = Number(
      overview.minutes_playtime_forever ?? overview.nPlaytimeForever ?? NaN
    );
    const minutesPlayedForever =
      Number.isFinite(minutesRaw) && minutesRaw >= 0 ? minutesRaw : undefined;

    return {
      appId,
      displayName: displayName || `App ${appId}`,
      isNonSteam,
      isInstalled,
      sizeOnDiskBytes,
      minutesPlayedForever,
      minutesPlayedTwoWeeks: nonNegativeInt(overview.minutes_playtime_last_two_weeks),
      lastPlayedAt: nonNegativeInt(overview.rt_last_time_played),
      releaseDate: nonNegativeInt(overview.rt_steam_release_date),
      storeCategories: Array.isArray(overview.store_category)
        ? overview.store_category.filter(Number.isInteger) : undefined,
      controllerSupport: nonNegativeInt(overview.controller_support),
      reviewScoreDesc,
      reviewPercent,
      deckCategory,
      artworkCandidates: Array.from(artworkSet),
    };
  } catch {
    return null;
  }
}

export function getCurrentPathname(spWin?: Window | null): string {
  try {
    const mainWinInst = getMainWindowInstance();
    const routerPath =
      mainWinInst?.m_locationPathname || mainWinInst?.LocationPathName;
    if (typeof routerPath === "string" && routerPath.length > 0) {
      return routerPath;
    }
  } catch {
    // Ignore and inspect window location
  }

  try {
    const hash = spWin?.location?.hash || "";
    if (hash.startsWith("#/")) {
      return hash.slice(1);
    }
    const locPath = spWin?.location?.pathname || "";
    if (locPath && locPath !== "/index.html" && locPath !== "/blank") {
      return locPath;
    }
  } catch {
    // Ignore
  }

  return "";
}

/**
 * Steam plays its startup and resume movies over an already focused library. The overlay is
 * removed after it fades out. This hidden image is in it on every client generation.
 */
function isSteamMoviePlaying(doc: Document): boolean {
  return Boolean(doc.querySelector?.('img[alt="Steam Spinner Preload"]'));
}

function hashedContextMenuClasses(): string[] {
  try {
    return sanitizeClassTokens([gamepadContextMenuClasses?.BasicContextMenuModal]);
  } catch {
    return [];
  }
}

export type SteamOverlay = "none" | "menu" | "modal";

/**
 * Report what Steam is showing over the page. The context menu for a game opens in Steam's
 * modal overlay as well, but it is reported separately because it only covers the page briefly.
 */
export function getSteamOverlay(doc: Document): SteamOverlay {
  if (isSteamMoviePlaying(doc)) return "modal";

  try {
    const mainWinInst = getMainWindowInstance();
    if (mainWinInst?.GetShowingGlobalModal?.() ||
        mainWinInst?.MenuStore?.IsAnySideMenuVisible?.()) {
      return "modal";
    }
  } catch {
    // Ignore store check failures
  }

  try {
    const menu = findOpenContextMenu(doc, hashedContextMenuClasses());
    if (findBlockingOverlay(doc, menu)) return "modal";
    return menu ? "menu" : "none";
  } catch {
    return "none";
  }
}

export function hasBlockingModalOrMenu(doc: Document): boolean {
  return getSteamOverlay(doc) !== "none";
}

/** The z-index that puts the preview under Steam's open context menu and its backdrop. */
export function contextMenuLayer(doc: Document): number {
  try {
    return layerBelow(findOpenContextMenu(doc, hashedContextMenuClasses()));
  } catch {
    return layerBelow(null);
  }
}

/**
 * Fetch user achievement completion progress for an owned Steam app from Steam's local stores/client.
 */
export async function fetchAppAchievements(
  appId: number
): Promise<AchievementProgress | null> {
  if (!Number.isFinite(appId) || appId <= 0 || isNonSteamAppId(appId)) {
    return null;
  }

  const g = globalThis as unknown as {
    appDetailsStore?: {
      GetAchievements?: (id: number) => { nAchieved?: number; nTotal?: number } | null;
      RequestAchievements?: (id: number) => Promise<void>;
    };
    SteamClient?: {
      Apps?: {
        GetMyAchievementsForApp?: (
          id: string
        ) => Promise<{ data?: { rgAchievements?: Array<{ bAchieved?: boolean }> } }>;
      };
    };
  };

  try {
    const cached = g.appDetailsStore?.GetAchievements?.(appId);
    if (cached && typeof cached.nTotal === "number" && cached.nTotal > 0) {
      return computeAchievementProgress(cached.nAchieved ?? 0, cached.nTotal);
    }
  } catch {
    // Fallback below
  }

  try {
    const steamClient =
      g.SteamClient ||
      (resolveSPWindow() as unknown as { SteamClient?: typeof g.SteamClient } | null)
        ?.SteamClient;
    const resp = await steamClient?.Apps?.GetMyAchievementsForApp?.(String(appId));
    const list = resp?.data?.rgAchievements;
    if (Array.isArray(list) && list.length > 0) {
      let achieved = 0;
      for (let i = 0; i < list.length; i += 1) {
        if (list[i]?.bAchieved) achieved += 1;
      }
      return computeAchievementProgress(achieved, list.length);
    }
  } catch {
    // Fallback below
  }

  try {
    if (typeof g.appDetailsStore?.RequestAchievements === "function") {
      await g.appDetailsStore.RequestAchievements(appId);
      const loaded = g.appDetailsStore?.GetAchievements?.(appId);
      if (loaded && typeof loaded.nTotal === "number" && loaded.nTotal > 0) {
        return computeAchievementProgress(loaded.nAchieved ?? 0, loaded.nTotal);
      }
    }
  } catch {
    // Ignore
  }

  return null;
}
