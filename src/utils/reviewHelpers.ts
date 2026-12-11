import type {
  AchievementProgress,
  HltbData,
  HltbDisplayMode,
  LocalAppOverview,
  ShortcutMode,
} from "../types";

const STEAM_REVIEW_SCORE_LABELS: Record<number, string> = {
  1: "Overwhelmingly Negative",
  2: "Very Negative",
  3: "Negative",
  4: "Mostly Negative",
  5: "Mixed",
  6: "Mostly Positive",
  7: "Positive",
  8: "Very Positive",
  9: "Overwhelmingly Positive",
};

/**
 * Map Steam's internal 0-9 review_score enum to its standard English descriptor.
 */
export function mapSteamReviewScoreToDesc(
  score: number | null | undefined
): string | null {
  if (typeof score !== "number" || !Number.isInteger(score)) return null;
  return STEAM_REVIEW_SCORE_LABELS[score] ?? null;
}

export type ReviewSentiment = "positive" | "mixed" | "negative" | "neutral";

export function getReviewSentiment(
  percent: number | null,
  desc: string | null
): ReviewSentiment {
  if (percent !== null) {
    if (percent >= 70) return "positive";
    if (percent >= 40) return "mixed";
    return "negative";
  }
  const lower = (desc || "").toLowerCase();
  if (lower.includes("positive")) return "positive";
  if (lower.includes("mixed")) return "mixed";
  if (lower.includes("negative")) return "negative";
  return "neutral";
}

export function formatReviewCount(total: number): string {
  if (!Number.isFinite(total) || total <= 0) return "";
  if (total >= 1_000_000) return `${(total / 1_000_000).toFixed(1)}M`;
  if (total >= 1_000) return `${(total / 1_000).toFixed(1)}K`;
  return String(total);
}

export function formatHltbHours(hours: number | null | undefined): string {
  if (typeof hours !== "number" || !Number.isFinite(hours) || hours <= 0) {
    return "";
  }
  if (hours < 1) {
    return `${Math.max(1, Math.round(hours * 60))}m`;
  }
  const rounded = Math.round(hours * 2) / 2;
  return Number.isInteger(rounded) ? `${rounded}h` : `${rounded.toFixed(1)}h`;
}

export function formatHltbDisplay(
  hltb: HltbData | null | undefined,
  mode: HltbDisplayMode
): string | null {
  if (!hltb || hltb.status !== "ok" || mode === "off") {
    return null;
  }

  if (mode === "main") {
    const t = formatHltbHours(hltb.mainHours ?? hltb.allStylesHours);
    return t ? `Main ${t}` : null;
  }

  if (mode === "main_extra") {
    const t = formatHltbHours(hltb.mainExtraHours ?? hltb.mainHours);
    return t ? `Main+ ${t}` : null;
  }

  if (mode === "completionist") {
    const t = formatHltbHours(hltb.completionistHours ?? hltb.mainExtraHours ?? hltb.mainHours);
    return t ? `100% ${t}` : null;
  }

  const parts: string[] = [];
  const main = formatHltbHours(hltb.mainHours);
  const extra = formatHltbHours(hltb.mainExtraHours);
  const comp = formatHltbHours(hltb.completionistHours);
  if (main) parts.push(`Main ${main}`);
  if (extra) parts.push(`Main+ ${extra}`);
  if (comp) parts.push(`100% ${comp}`);
  if (parts.length === 0) {
    const all = formatHltbHours(hltb.allStylesHours);
    if (all) parts.push(`All ${all}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * Compute when to begin speculative preloading (metadata + HLTB + poster artwork)
 * while the user rests on a library card before the full hover delay expires.
 * Returns null if the configured hover delay is too short to benefit.
 */
export function computePreloadDelayMs(hoverDelayMs: number): number | null {
  if (!Number.isFinite(hoverDelayMs) || hoverDelayMs <= 450) {
    return null;
  }
  return Math.max(300, Math.min(450, Math.floor(hoverDelayMs * 0.35)));
}

/**
 * Compute when to silently mount and pre-buffer the trailer player before the full
 * hover delay expires so the first video frame is already decoded on reveal.
 */
export function computeVideoPrebufferDelayMs(
  hoverDelayMs: number,
  waitForTrailerReady: boolean
): number | null {
  if (!waitForTrailerReady || !Number.isFinite(hoverDelayMs) || hoverDelayMs <= 450) {
    return null;
  }
  if (hoverDelayMs >= 900) {
    return Math.max(450, hoverDelayMs - 600);
  }
  return Math.max(300, Math.floor(hoverDelayMs * 0.5));
}

export function computeAchievementProgress(
  achieved: number,
  total: number
): AchievementProgress | null {
  if (!Number.isFinite(total) || total <= 0) {
    return null;
  }
  const safeTotal = Math.floor(total);
  if (safeTotal <= 0) return null;
  const safeAchieved = Number.isFinite(achieved)
    ? Math.max(0, Math.min(safeTotal, Math.floor(achieved)))
    : 0;

  let percent = 0;
  if (safeAchieved >= safeTotal) {
    percent = 100;
  } else if (safeAchieved > 0) {
    percent = Math.min(99, Math.round((safeAchieved / safeTotal) * 100));
  }

  return {
    achieved: safeAchieved,
    total: safeTotal,
    percent,
  };
}

export function formatAchievementSummary(
  progress: AchievementProgress | null | undefined
): string | null {
  if (!progress || !Number.isFinite(progress.total) || progress.total <= 0) {
    return null;
  }
  return `${progress.achieved} / ${progress.total} (${progress.percent}%)`;
}

const SHORTCUT_CODES: Record<ShortcutMode, number | null> = {
  y: 4,     // GamepadButton.OPTIONS
  l3: 15,   // GamepadButton.LSTICK_CLICK
  r3: 16,   // GamepadButton.RSTICK_CLICK
  none: null,
};

const SHORTCUT_LABELS: Record<ShortcutMode, string | null> = {
  y: "Y",
  l3: "L3",
  r3: "R3",
  none: null,
};

export function getShortcutButtonCode(mode: ShortcutMode): number | null {
  return SHORTCUT_CODES[mode] ?? null;
}

export function getShortcutLabel(mode: ShortcutMode): string | null {
  return SHORTCUT_LABELS[mode] ?? null;
}

export function getMuteShortcutButtonCode(mode: ShortcutMode): number | null {
  return getShortcutButtonCode(mode);
}

export function getMuteShortcutLabel(mode: ShortcutMode): string | null {
  return getShortcutLabel(mode);
}

export function formatPlaytimeCompact(
  minutes: number | null | undefined
): string | null {
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes <= 0) {
    return null;
  }
  if (minutes < 60) {
    return `${Math.round(minutes)}m played`;
  }
  const hours = minutes / 60;
  return `${hours >= 100 ? Math.round(hours) : hours.toFixed(1)}h played`;
}

export function formatDiskSizeCompact(
  bytes: number | null | undefined
): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) {
    return `${Math.max(1, Math.round(mb))} MB`;
  }
  const gb = mb / 1024;
  if (gb < 1024) {
    return `${gb >= 100 ? Math.round(gb) : gb.toFixed(1)} GB`;
  }
  return `${(gb / 1024).toFixed(1)} TB`;
}

export function formatLibraryStatusLabel(
  overview: LocalAppOverview | null | undefined
): string | null {
  if (!overview) return null;
  const parts: string[] = [];

  if (overview.isInstalled) {
    const size = formatDiskSizeCompact(overview.sizeOnDiskBytes);
    parts.push(size ? `Installed · ${size}` : "Installed");
  }

  const playtime = formatPlaytimeCompact(overview.minutesPlayedForever);
  if (playtime) {
    parts.push(playtime);
  } else if (!overview.isNonSteam) {
    parts.push("Unplayed");
  }

  return parts.length > 0 ? parts.join(" · ") : null;
}

export function getDeckBadgeInfo(
  category: number | null | undefined
): { label: string; tone: "verified" | "playable" | "unsupported" } | null {
  if (category === 3) return { label: "Deck Verified", tone: "verified" };
  if (category === 2) return { label: "Deck Playable", tone: "playable" };
  if (category === 1) return { label: "Unsupported", tone: "unsupported" };
  return null;
}

const PROTONDB_LABELS: Record<string, string> = {
  platinum: "ProtonDB Platinum",
  gold: "ProtonDB Gold",
  silver: "ProtonDB Silver",
  bronze: "ProtonDB Bronze",
  borked: "ProtonDB Borked",
  native: "Linux Native",
};

export function getProtonDbBadgeInfo(
  tier: string | null | undefined
): { label: string; tier: string } | null {
  if (!tier) return null;
  const normalized = String(tier).trim().toLowerCase();
  const label = PROTONDB_LABELS[normalized];
  return label ? { label, tier: normalized } : null;
}
