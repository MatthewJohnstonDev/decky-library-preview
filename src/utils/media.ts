import type { GamePreviewData, PluginSettings, ShortcutMode } from "../types";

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
  // On demand adds a still artwork slot before the first trailer.
  const start = manual && count ? 1 : 0;
  const position = index % (start + count + slideCount || 1) - start;
  const trailer = deferred ? null : trailers[position] ?? null;
  const inSlides = position >= count && slideCount > 0;
  let action: string | null = null;
  if (position < 0) action = "Play Trailer";
  else if (slideOnly && slideCount > 1) action = "Next Screenshot";
  else if (count && start + count + slideCount > 1) {
    action = start && position === count + slideCount - 1 ? "Show Artwork" : "Next Media";
  }
  return {
    trailer,
    trailerLabel: trailer && count > 1 ? `Trailer ${position + 1}/${count}` : null,
    slides: inSlides || (trailer && settings.screenshotSlideshow && !settings.reduceMotion) ? slides : [],
    slideStart: inSlides ? position - count : 0,
    cycle: action ? cycle : "none" as const,
    action,
    mute: trailer && mute !== settings.toggleShortcut && mute !== cycle ? mute : "none" as const,
  };
}
