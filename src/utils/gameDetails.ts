import type { DeckNote, GamePreviewData, LocalAppOverview } from "../types";

export function releaseLabel(preview: GamePreviewData | null, local: LocalAppOverview | null): string | null {
  if (preview?.releaseDate) return preview.releaseDate;
  if (preview?.releaseYear === "Coming Soon") return preview.releaseYear;
  const seconds = local?.releaseDate;
  if (seconds && seconds > 0 && seconds < 4102444800) {
    return new Date(seconds * 1000).toLocaleDateString(undefined, {
      day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
    });
  }
  return preview?.releaseYear ?? null;
}

// Compare local calendar dates so yesterday is correct around midnight and DST changes.
function calendarDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
}

export function activityLabel(local: LocalAppOverview | null, now = new Date()): string {
  const parts: string[] = [];
  const last = local?.lastPlayedAt;
  if (last && last > 0 && last * 1000 <= now.getTime()) {
    const days = calendarDay(now) - calendarDay(new Date(last * 1000));
    parts.push("Last played " + (days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`));
  }
  const minutes = local?.minutesPlayedTwoWeeks;
  if (minutes != null && (minutes > 0 || (minutes === 0 && parts.length))) {
    const duration = minutes < 60 ? `${minutes}m` : `${+(minutes / 60).toFixed(1)}h`;
    parts.push(`${duration} in past 2 weeks`);
  }
  return parts.join(" · ");
}

export function gameFeatures(preview: GamePreviewData | null, local: LocalAppOverview | null) {
  const categories = new Set(preview?.categories ?? local?.storeCategories);
  const controller = preview?.controllerSupport ??
    (categories.has(28) ? "full" : categories.has(18) ? "partial" :
      local?.controllerSupport === 2 ? "full" : local?.controllerSupport === 1 ? "partial" : null);
  return {
    controller,
    multiplayer: categories.has(1),
    coOp: categories.has(9),
    cloud: categories.has(23),
    remote: categories.has(44),
    dlc: preview?.dlcCount ?? 0,
  };
}

const NOTE_LABELS: Record<string, string> = {
  UnsupportedAntiCheatConfiguration: "Unsupported anti-cheat",
  UnsupportedAntiCheat_Other: "Unsupported anti-cheat",
  UnsupportedGraphicsPerformance: "Graphics performance issues",
  SteamOSDoesNotSupport: "Incompatible with SteamOS",
  SteamOSDoesNotSupport_VR: "Requires VR",
  SteamOSDoesNotSupport_OperatingSystem: "Unsupported operating system",
  SteamOSDoesNotSupport_Software: "Incompatible software",
  DefaultControllerConfigNotFullyFunctional: "Some controls need remapping",
  ControllerGlyphsDoNotMatchDeckDevice: "Button prompts differ",
  TextInputDoesNotAutomaticallyInvokesKeyboard: "Open keyboard manually",
  InterfaceTextIsNotLegible: "Small text",
  LauncherInteractionIssues: "Launcher needs touch or mouse",
  GamepadNotEnabledByDefault: "Enable controller manually",
  DefaultConfigurationIsNotPerformant: "Adjust graphics settings",
  DisplayOutputNotCorrectlyScaled: "Display scaling issues",
  NativeResolutionNotSupported: "No native resolution",
  NotFullyFunctionalWithoutExternalKeyboard: "External keyboard needed",
  FirstTimeSetupRequiresActiveInternetConnection: "First launch needs internet",
  SingleplayerGameplayRequiresActiveInternetConnection: "Single player needs internet",
  CrossPlatformCloudSavesNotSupported: "No cross-platform saves",
  ResumeFromSleepNotFunctional: "Cannot resume from sleep",
};

function deckNoteLabel(token: string): string | undefined {
  const prefix = "#SteamDeckVerified_TestResult_";
  if (!token.startsWith(prefix)) return;
  const name = token.slice(prefix.length);
  if (Object.prototype.hasOwnProperty.call(NOTE_LABELS, name)) return NOTE_LABELS[name];
  try {
    const { LocalizationManager } = globalThis as typeof globalThis & {
      LocalizationManager?: { LocalizeString?(key: string, silent: boolean): string | undefined };
    };
    const text = LocalizationManager?.LocalizeString?.(token, true);
    if (text && text !== token && !text.includes("%")) return text;
  } catch {
    // The Steam localizer is optional on older clients.
  }
  return undefined;
}

export function deckReasons(notes: DeckNote[] = []): string[] {
  const labels = new Set<string>();
  // Put blockers and caveats before informational notes.
  for (const type of [2, 3, 1]) {
    for (const note of notes) {
      if (note.type !== type) continue;
      const label = deckNoteLabel(note.token);
      if (label) labels.add(label);
    }
  }
  return [...labels];
}

// Each optional row is 16px high with an 8px gap at the reference width.
// Keep at least three 20px description lines when a summary is available.
export function detailCapacity(height: number, scale: number, hasDescription: boolean): number {
  const available = height / scale + (hasDescription ? -60 : 8);
  return Math.max(0, Math.floor(available / 24));
}
