import type {
  GamePreviewData,
  MuteShortcutMode,
  PluginSettings,
  ShortcutMode,
  ToggleShortcutMode,
} from "../types";

// Manual playback must be reachable even with a disabled or conflicting old binding.
export function mediaShortcut(settings: PluginSettings): ShortcutMode {
  const { mediaCycleShortcut, toggleShortcut } = settings;
  if (mediaCycleShortcut !== toggleShortcut && mediaCycleShortcut !== "none") return mediaCycleShortcut;
  if (settings.playbackMode !== "on_demand" && !settings.reduceMotion) return "none";
  return (["l3", "r3", "y"] as const).find(key =>
    key !== toggleShortcut && key !== settings.muteShortcut
  )!;
}

// Share the same media selection between the player, controller and both hint locations.
export function mediaState(
  preview: GamePreviewData | null,
  settings: PluginSettings,
  index: number,
  deferred = false,
  offline = false,
  trailerFailed = false,
) {
  const available = !offline && !preview?.offline && preview?.status === "ok";
  const slides = available ? preview.screenshots ?? [] : [];
  const trailers = available && settings.playbackMode !== "screenshots"
    ? (preview.trailers?.length ? preview.trailers : preview.trailer ? [preview.trailer] : [])
        .filter(t => t.hlsUrl || t.dashAv1Url || t.mp4Url || t.webmUrl)
    : [];
  const manual = settings.playbackMode === "on_demand" || settings.reduceMotion;
  const cycle = mediaShortcut(settings);
  const mute = settings.muteShortcut;
  const count = trailers.length;
  const slideOnly = !count && (settings.playbackMode === "screenshots" || settings.screenshotSlideshow);
  const slideCount = slides.length && (count || slideOnly)
    ? (settings.reduceMotion || slideOnly ? slides.length : 1) : 0;
  // On demand starts with still artwork before trailers, and before screenshots when no trailer exists.
  const onDemandSlides = !count && settings.playbackMode === "on_demand" && slideCount > 0;
  const start = (manual && count) || onDemandSlides ? 1 : 0;
  const position = index % (start + count + slideCount || 1) - start;
  const trailer = deferred ? null : trailers[position] ?? null;
  const inSlides = position >= count && slideCount > 0;
  let action: string | null = null;
  if (position < 0) action = count ? "Play Trailer" : "View Screenshots";
  else if (slideOnly && start && position === slideCount - 1) action = "Show Artwork";
  else if (slideOnly && slideCount > 1) action = "Next Screenshot";
  else if (count && start + count + slideCount > 1) {
    action = start && position === count + slideCount - 1 ? "Show Artwork" : "Next Media";
  }
  const hasActiveTrailer = Boolean(trailer && !trailerFailed);
  return {
    trailer,
    trailerLabel: hasActiveTrailer && count > 1 ? `Trailer ${position + 1}/${count}` : null,
    slides: inSlides || (trailer && settings.screenshotSlideshow && !settings.reduceMotion) ? slides : [],
    slideStart: inSlides ? position - count : 0,
    onDemandActive: Boolean(manual && position >= 0 && trailer),
    cycle: action ? cycle : "none" as const,
    action,
    mute: hasActiveTrailer && mute !== settings.toggleShortcut && mute !== cycle ? mute : "none" as const,
  };
}

export function compactMediaActionLabel(action: string | null): string | null {
  if (!action) return null;
  if (action === "Play Trailer") return "Play";
  if (action === "View Screenshots") return "Slides";
  if (action === "Next Screenshot" || action === "Next Media") return "Next";
  if (action === "Show Artwork") return "Artwork";
  return action;
}

export interface FooterHintsLayout {
  location: "footer" | "card";
  compact: boolean;
}

function estimateFooterWidth(labels: readonly string[], keyboardActive: boolean): number {
  if (labels.length === 0) return 0;
  const keyWidth = keyboardActive ? 36 : 24;
  const itemWidths = labels.reduce(
    (sum, label) => sum + keyWidth + 6 + Math.ceil(label.length * 7.6) + 4,
    0
  );
  // 16px flex gap between items + 14px right padding before the footer divider
  return itemWidths + Math.max(0, labels.length - 1) * 16 + 14;
}

/**
 * Decide whether the longest valid action set for the current settings and input mode
 * fits inside Steam's footer slot, keeping control placement stable across games.
 */
export function resolveFooterHintsLayout(
  slotWidth: number | null | undefined,
  settings: PluginSettings,
  keyboardActive: boolean
): FooterHintsLayout {
  if (!settings.showControlHints || typeof slotWidth !== "number" || slotWidth <= 0) {
    return { location: "card", compact: false };
  }
  const cycle = mediaShortcut(settings);
  const hasMute =
    settings.playbackMode !== "screenshots" &&
    settings.muteShortcut !== "none" &&
    settings.muteShortcut !== settings.toggleShortcut &&
    settings.muteShortcut !== cycle;
  const hasCycle = cycle !== "none";

  const fullLabels: string[] = [];
  const compactLabels: string[] = [];
  if (hasMute) {
    fullLabels.push("Unmute");
    compactLabels.push("Unmute");
  }
  if (hasCycle) {
    fullLabels.push(settings.playbackMode === "screenshots" ? "Next Screenshot" : "Next Media");
    compactLabels.push("Artwork");
  }
  fullLabels.push("Close Preview");
  compactLabels.push("Close");

  if (slotWidth >= estimateFooterWidth(fullLabels, keyboardActive)) {
    return { location: "footer", compact: false };
  }
  if (slotWidth >= estimateFooterWidth(compactLabels, keyboardActive)) {
    return { location: "footer", compact: true };
  }
  return { location: "card", compact: false };
}

export type BindingField = "toggleShortcut" | "mediaCycleShortcut" | "muteShortcut";

const BINDING_NAMES: Record<BindingField, string> = {
  toggleShortcut: "Preview",
  mediaCycleShortcut: "Media",
  muteShortcut: "Mute",
};

const BUTTON_LABELS: Record<ShortcutMode, string> = {
  y: "Y",
  l3: "L3",
  r3: "R3",
  none: "Disabled",
};

/**
 * Update a shortcut binding, atomically swapping with any active binding it collides with
 * instead of silently disabling the other control.
 */
export function resolveBindingChange(
  settings: PluginSettings,
  field: BindingField,
  nextValue: ShortcutMode
): { patch: Partial<PluginSettings>; message: string | null } {
  const prevValue = settings[field];
  if (prevValue === nextValue) return { patch: {}, message: null };
  const patch: Partial<PluginSettings> = {};
  if (field === "toggleShortcut") {
    patch.toggleShortcut = nextValue as ToggleShortcutMode;
  } else if (field === "mediaCycleShortcut") {
    patch.mediaCycleShortcut = nextValue;
  } else {
    patch.muteShortcut = nextValue as MuteShortcutMode;
  }

  if (nextValue === "none") {
    return { patch, message: null };
  }

  const effectiveMedia = mediaShortcut(settings);
  const otherFields: BindingField[] = (
    ["toggleShortcut", "mediaCycleShortcut", "muteShortcut"] as const
  ).filter((other) => other !== field);

  for (const other of otherFields) {
    const otherValue = other === "mediaCycleShortcut" ? effectiveMedia : settings[other];
    if (otherValue !== nextValue) continue;
    const otherRequiresButton =
      other === "toggleShortcut" ||
      (other === "mediaCycleShortcut" &&
        (settings.playbackMode === "on_demand" || settings.reduceMotion));
    let replacement: ShortcutMode = prevValue;
    if (replacement === "none" && otherRequiresButton) {
      const thirdField = otherFields.find((f) => f !== other)!;
      const thirdValue = thirdField === "mediaCycleShortcut" ? effectiveMedia : settings[thirdField];
      replacement = (["r3", "l3", "y"] as const).find(
        (key) => key !== nextValue && key !== thirdValue
      ) ?? "r3";
    }
    if (other === "toggleShortcut") {
      patch.toggleShortcut = replacement as ToggleShortcutMode;
    } else if (other === "mediaCycleShortcut") {
      patch.mediaCycleShortcut = replacement;
    } else {
      patch.muteShortcut = replacement as MuteShortcutMode;
    }
    const nextLabel = BUTTON_LABELS[nextValue];
    const movedLabel = BUTTON_LABELS[replacement];
    const message = replacement === "none"
      ? `${BINDING_NAMES[field]} is now ${nextLabel}. ${BINDING_NAMES[other]} is Disabled.`
      : `${BINDING_NAMES[field]} is now ${nextLabel}. ${BINDING_NAMES[other]} moved to ${movedLabel}.`;
    return { patch, message };
  }

  return { patch, message: null };
}
