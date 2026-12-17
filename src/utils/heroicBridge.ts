interface HeroicBridge {
  version?: unknown;
  getSteamAppIdForShortcut?: (shortcutId: number) => unknown;
}

/**
 * Ask the Heroic Integration plugin which Steam release a shortcut matches, if it is installed.
 * Reloading that plugin replaces the bridge, so look it up every time instead of keeping it.
 */
export function getHeroicStoreAppId(shortcutId: number): number | null {
  try {
    const bridge = (window as unknown as { __HEROIC_INTEGRATION__?: HeroicBridge })
      .__HEROIC_INTEGRATION__;
    if (bridge?.version !== 1) return null;
    const id = bridge.getSteamAppIdForShortcut?.(shortcutId);
    return typeof id === "number" && Number.isInteger(id) && id > 0 && id < 2147483648 ? id : null;
  } catch {
    return null;
  }
}
