import type { PositionedRect, ViewportSize } from "../types";

export interface SplitPositionOptions {
  splitWidth?: number;
  autoWidth?: boolean;
  topSafeMargin?: number;
  bottomSafeMargin?: number;
}

const DEFAULT_TOP_SAFE_MARGIN = 48;
const DEFAULT_BOTTOM_SAFE_MARGIN = 48;
export const SPLIT_DEFAULT_WIDTH = 380;
export const SPLIT_MIN_WIDTH = 280;
export const SPLIT_MAX_WIDTH = 560;
const AUTO_WIDTH_FRACTION = 0.3;
export const SPLIT_AUTO_MAX_WIDTH = 760;
// Text stops growing at twice its size on the Deck.
const MAX_INSPECTOR_SCALE = 2;

function maxWidthForViewport(viewportWidth: number, maxWidth: number): number {
  return Math.max(SPLIT_MIN_WIDTH, Math.min(maxWidth, Math.round(viewportWidth * 0.5)));
}

/**
 * Clamp requested split inspector width safely for the current viewport.
 */
export function clampSplitWidth(
  requestedWidth: number | undefined,
  viewportWidth: number
): number {
  return Math.min(
    Math.max(SPLIT_MIN_WIDTH, requestedWidth ?? SPLIT_DEFAULT_WIDTH),
    maxWidthForViewport(viewportWidth, SPLIT_MAX_WIDTH)
  );
}

/**
 * The inspector width for the settings: a fixed width, or about 30% of the screen when automatic.
 */
export function resolveSplitWidth(
  options: { splitWidth?: number; autoWidth?: boolean },
  viewportWidth: number
): number {
  if (!options.autoWidth) return clampSplitWidth(options.splitWidth, viewportWidth);
  const width = Math.round(viewportWidth * AUTO_WIDTH_FRACTION);
  return Math.min(
    Math.max(SPLIT_MIN_WIDTH, Number.isFinite(width) ? width : SPLIT_DEFAULT_WIDTH),
    maxWidthForViewport(viewportWidth, SPLIT_AUTO_MAX_WIDTH)
  );
}

/**
 * How much larger the inspector's text and spacing are than on the Deck. Narrower inspectors
 * keep the Deck's sizes so text stays readable.
 */
export function inspectorScale(width: number, height = Infinity): number {
  if (!Number.isFinite(width) || width <= SPLIT_DEFAULT_WIDTH) return 1;
  return Math.round(Math.min(MAX_INSPECTOR_SCALE, width / SPLIT_DEFAULT_WIDTH, Math.max(1, height / 600)) * 1000) / 1000;
}

/**
 * Compute pixel-flush Split-Screen Side Inspector coordinates along the right edge
 * between Steam's top Header and bottom Footer bars.
 */
export function computeSplitInspectorPosition(
  viewport: ViewportSize,
  options: SplitPositionOptions = {}
): PositionedRect {
  const topSafe = options.topSafeMargin ?? DEFAULT_TOP_SAFE_MARGIN;
  const bottomSafe = options.bottomSafeMargin ?? DEFAULT_BOTTOM_SAFE_MARGIN;
  const availableHeight = Math.max(200, viewport.height - topSafe - bottomSafe);
  const width = resolveSplitWidth(options, viewport.width);

  return {
    left: Math.round(viewport.width - width),
    top: Math.round(topSafe),
    width: Math.round(width),
    height: Math.round(availableHeight),
  };
}
