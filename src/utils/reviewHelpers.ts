import type {
  HltbData,
  HltbDisplayMode,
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
    const t = formatHltbHours(hltb.mainHours);
    return t ? `Main ${t}` : null;
  }

  if (mode === "main_extra") {
    const t = formatHltbHours(hltb.mainExtraHours);
    return t ? `Main+ ${t}` : null;
  }

  if (mode === "completionist") {
    const t = formatHltbHours(hltb.completionistHours);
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

export const PREVIEW_KEY = "F10";
export const MUTE_KEY = "F5";
export const MEDIA_KEY = "F11";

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

export function getShortcutLabel(mode: ShortcutMode, keyboardKey?: string): string | null {
  if (mode === "none") return null;
  return keyboardKey ?? SHORTCUT_LABELS[mode] ?? null;
}

export function getMuteShortcutButtonCode(mode: ShortcutMode): number | null {
  return getShortcutButtonCode(mode);
}

export function getMuteShortcutLabel(mode: ShortcutMode): string | null {
  return getShortcutLabel(mode);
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
