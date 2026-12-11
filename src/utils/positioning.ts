import type { PositionedRect, ViewportSize } from "../types";

export interface SplitPositionOptions {
  splitWidth?: number;
  topSafeMargin?: number;
  bottomSafeMargin?: number;
}

const DEFAULT_TOP_SAFE_MARGIN = 48;
const DEFAULT_BOTTOM_SAFE_MARGIN = 48;
export const SPLIT_DEFAULT_WIDTH = 380;
export const SPLIT_MIN_WIDTH = 280;
export const SPLIT_MAX_WIDTH = 560;

/**
 * Clamp requested split inspector width safely for the current viewport.
 */
export function clampSplitWidth(
  requestedWidth: number | undefined,
  viewportWidth: number
): number {
  const maxForViewport = Math.max(
    SPLIT_MIN_WIDTH,
    Math.min(SPLIT_MAX_WIDTH, Math.round(viewportWidth * 0.5))
  );
  return Math.min(
    Math.max(SPLIT_MIN_WIDTH, requestedWidth ?? SPLIT_DEFAULT_WIDTH),
    maxForViewport
  );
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
  const width = clampSplitWidth(options.splitWidth, viewport.width);

  return {
    left: Math.round(viewport.width - width),
    top: Math.round(topSafe),
    width: Math.round(width),
    height: Math.round(availableHeight),
  };
}
