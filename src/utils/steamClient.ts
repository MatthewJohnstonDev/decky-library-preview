import { findSP, getFocusNavController, Navigation, Router } from "@decky/ui";
import type { AchievementProgress, LocalAppOverview, PluginSettings } from "../types";
import { isNonSteamAppId } from "./appIdExtractor";
import { computeAchievementProgress, mapSteamReviewScoreToDesc } from "./reviewHelpers";

export {
  formatPlaytime,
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

/**
 * Safely resolve the Steam Big Picture (SP) main window, returning null if it hasn't mounted yet.
 */
export function resolveSPWindow(fallbackDoc?: Document | null): Window | null {
  try {
    const mainWinInst = getMainWindowInstance();
    const browserWin = mainWinInst?.BrowserWindow || mainWinInst?.m_BrowserWindow;
    if (browserWin && browserWin.document && browserWin.document.body) {
      return browserWin;
    }
  } catch {
    // Fallback below
  }

  try {
    const windowStore = getWindowStore();
    const windows = windowStore?.SteamUIWindows;
    if (Array.isArray(windows)) {
      for (const winInst of windows) {
        const bw = winInst?.BrowserWindow || winInst?.m_BrowserWindow;
        if (bw?.document?.body && bw.document.title !== "SharedJSContext") {
          return bw;
        }
      }
    }
  } catch {
    // Fallback below
  }

  try {
    const sp = findSP();
    if (sp && sp.document && sp.document.body) {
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

/**
 * Safely read local metadata from Steam's internal `appStore`.
 */
export function getLocalAppOverview(appId: number): LocalAppOverview | null {
  try {
    const g = globalThis as unknown as {
      appStore?: {
        GetAppOverviewByAppID?: (id: number) => any;
        GetAppOverviewByGameID?: (id: string) => any;
      };
    };
    const store = g.appStore;
    if (!store) return null;

    const overview =
      store.GetAppOverviewByAppID?.(appId) ??
      store.GetAppOverviewByGameID?.(String(appId));

    if (!overview) return null;

    const displayName = String(overview.display_name || overview.strDisplayName || "").trim();
    const isNonSteam =
      Boolean(overview.BIsShortcut?.() || overview.BIsModOrShortcut?.()) ||
      isNonSteamAppId(appId);

    const perClient = overview.local_per_client_data ?? overview.GetPerClientData?.("local");
    const isInstalled = perClient?.installed === true;
    const minutesPlayedForever = Number(
      overview.minutes_playtime_forever ?? overview.nPlaytimeForever ?? 0
    );
    const lastPlayedRaw = Number(
      overview.rt_last_time_played ?? overview.GetLastTimePlayed?.() ?? 0
    );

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

    const anyStore = store as any;
    addArt(anyStore.GetCustomHeroImageURLs?.(overview));
    addArt(anyStore.GetCustomImageURLs?.(overview, "hero"));
    addArt(anyStore.GetCustomLandcapeImageURLs?.(overview));

    if (isNonSteam) {
      addArt(`https://steamloopback.host/customimages/${appId}_hero.png`);
      addArt(`https://steamloopback.host/customimages/${appId}_hero.jpg`);
      addArt(`https://steamloopback.host/customimages/${appId}_hero.webp`);
      addArt(`https://steamloopback.host/customimages/${appId}.png`);
      addArt(`https://steamloopback.host/customimages/${appId}.jpg`);
      addArt(`https://steamloopback.host/customimages/${appId}p.png`);
      addArt(`https://steamloopback.host/customimages/${appId}p.jpg`);
    }

    addArt(anyStore.GetCustomVerticalCapsuleURLs?.(overview));
    addArt(anyStore.GetVerticalCapsuleURLForApp?.(overview));
    addArt(anyStore.GetCachedVerticalCapsuleURL?.(overview));

    const gameId = String(overview.GetGameID?.() || overview.gameid || appId);
    const sizeRaw = Number(
      overview.size_on_disk ?? perClient?.bytes_total ?? 0
    );
    const sizeOnDiskBytes = Number.isFinite(sizeRaw) && sizeRaw > 0 ? sizeRaw : 0;
    const deckCatRaw = Number(overview.steam_deck_compat_category || 0);
    const deckCategory = Number.isFinite(deckCatRaw) && deckCatRaw > 0 ? deckCatRaw : 0;

    return {
      appId,
      gameId,
      displayName: displayName || `App ${appId}`,
      isNonSteam,
      isInstalled,
      minutesPlayedForever: Number.isFinite(minutesPlayedForever) ? minutesPlayedForever : 0,
      lastPlayedTimestamp: lastPlayedRaw > 0 ? lastPlayedRaw : null,
      reviewScoreDesc,
      reviewPercent,
      sizeOnDiskBytes,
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
 * Determine if the current Steam UI route allows showing library card previews.
 */
export function isPreviewAllowedOnRoute(
  pathname: string,
  settings: PluginSettings
): boolean {
  if (!settings.enabled) return false;
  if (!pathname || pathname === "/index.html") {
    return settings.showOnHome || settings.showOnLibrary;
  }

  const lower = pathname.toLowerCase();

  // Never show while inside a specific game's App Details page, store, settings, or overlays
  if (
    lower.includes("/library/app/") ||
    lower.includes("/steamweb") ||
    lower.includes("/settings") ||
    lower.includes("/zoo") ||
    lower.includes("/console") ||
    lower.includes("/login") ||
    lower.includes("/media") ||
    lower.includes("/chat") ||
    lower.includes("/downloads") ||
    lower.includes("/approperties")
  ) {
    return false;
  }

  const isHome = lower === "/library/home" || lower === "/" || lower.endsWith("/home");
  const isLibrary =
    (lower.startsWith("/library") && !isHome) ||
    lower.includes("collection") ||
    lower.includes("library");

  if (isHome) return settings.showOnHome;
  if (isLibrary) return settings.showOnLibrary;

  return settings.showOnHome || settings.showOnLibrary;
}

export function hasBlockingModalOrMenu(doc: Document): boolean {
  try {
    const mainWinInst = getMainWindowInstance();
    if (mainWinInst?.GetShowingGlobalModal?.()) {
      return true;
    }
    if (mainWinInst?.MenuStore?.IsAnySideMenuVisible?.()) {
      return true;
    }
  } catch {
    // Ignore store check failures
  }

  try {
    const overlays = doc.querySelectorAll(
      ".ModalOverlayContent, .FullModalOverlay, [role='dialog'][aria-modal='true']"
    );
    for (let i = 0; i < overlays.length; i += 1) {
      const overlay = overlays[i] as HTMLElement;
      if (typeof overlay.getBoundingClientRect === "function") {
        const rect = overlay.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          return true;
        }
      }
    }
  } catch {
    // Ignore
  }
  return false;
}

/**
 * Launch an installed/non-Steam game or open the Steam install wizard if uninstalled.
 */
export function launchOrInstallApp(
  appId: number,
  overview: LocalAppOverview | null
): "play" | "install" | "store" {
  if (overview === null && !isNonSteamAppId(appId)) {
    const storeUrl = `https://store.steampowered.com/app/${appId}/`;
    try {
      Navigation.NavigateToSteamWeb(storeUrl);
      return "store";
    } catch {
      try {
        Navigation.NavigateToExternalWeb(storeUrl);
      } catch {
        // Ignore
      }
      return "store";
    }
  }

  const canPlay = Boolean(
    overview?.isInstalled || overview?.isNonSteam || isNonSteamAppId(appId)
  );
  const gameId = overview?.gameId || String(appId);
  const steamClient =
    (globalThis as unknown as { SteamClient?: any }).SteamClient ||
    (resolveSPWindow() as unknown as { SteamClient?: any } | null)?.SteamClient;

  if (canPlay) {
    try {
      if (steamClient?.Apps?.RunGame) {
        steamClient.Apps.RunGame(gameId, "", -1, 100);
        return "play";
      }
    } catch {
      // Fallback to steam:// URL below
    }
    try {
      steamClient?.URL?.ExecuteSteamURL?.(`steam://rungameid/${gameId}`);
    } catch {
      // Ignore URL execution failures
    }
    return "play";
  }

  try {
    if (steamClient?.URL?.ExecuteSteamURL) {
      steamClient.URL.ExecuteSteamURL(`steam://install/${appId}`);
      return "install";
    }
  } catch {
    // Fallback to InstallWizard below
  }
  try {
    steamClient?.Installs?.OpenInstallWizard?.([appId]);
  } catch {
    // Ignore install wizard errors
  }
  return "install";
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
