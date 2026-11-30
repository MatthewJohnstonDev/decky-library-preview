import type {
  CardPositionMode,
  PositionedRect,
  RectBox,
  ViewportSize,
} from "../types";

export interface PositioningOptions {
  cardWidth: number;
  cardHeight?: number;
  position?: CardPositionMode;
  descriptionLines?: number;
  estimatedHeight?: number;
  topSafeMargin?: number;
  bottomSafeMargin?: number;
  horizontalMargin?: number;
}

const DEFAULT_TOP_SAFE_MARGIN = 48;
const DEFAULT_BOTTOM_SAFE_MARGIN = 48;
const DEFAULT_HORIZONTAL_MARGIN = 16;

/**
 * Compute viewport-clamped floating coordinates for the expanded preview card.
 * Supports anchoring over the focused card, centering on screen, or pinning to screen regions,
 * while respecting SteamOS top header (~48px) and bottom footer bar (~48px).
 */
export function computePreviewPosition(
  anchor: RectBox,
  viewport: ViewportSize,
  options: PositioningOptions
): PositionedRect {
  const topSafe = options.topSafeMargin ?? DEFAULT_TOP_SAFE_MARGIN;
  const bottomSafe = options.bottomSafeMargin ?? DEFAULT_BOTTOM_SAFE_MARGIN;
  const sideMargin = options.horizontalMargin ?? DEFAULT_HORIZONTAL_MARGIN;
  const position = options.position ?? "over_card";

  const maxAllowedWidth = Math.max(280, viewport.width - sideMargin * 2);
  const cardWidth = Math.min(Math.max(280, options.cardWidth), maxAllowedWidth);

  const availableHeight = Math.max(240, viewport.height - topSafe - bottomSafe);
  const requestedHeight = options.cardHeight ?? 0;
  const explicitHeight =
    requestedHeight > 0
      ? Math.min(Math.max(240, requestedHeight), availableHeight)
      : null;

  const descLines = options.descriptionLines ?? 3;
  const autoEstimated = Math.min(
    availableHeight,
    Math.max(280, Math.round(cardWidth * (9 / 16)) + 250 + descLines * 19)
  );
  const layoutHeight = Math.min(
    availableHeight,
    explicitHeight ?? options.estimatedHeight ?? autoEstimated
  );

  const minLeft = sideMargin;
  const maxLeft = Math.max(minLeft, viewport.width - sideMargin - cardWidth);
  const minTop = topSafe;
  const maxTop = Math.max(minTop, viewport.height - bottomSafe - layoutHeight);

  let left: number;
  let top: number;
  let originX: "left" | "center" | "right" = "center";
  let originY: "top" | "center" | "bottom" = "center";

  if (position === "center") {
    left = (viewport.width - cardWidth) / 2;
    top = topSafe + (availableHeight - layoutHeight) / 2;
    originX = "center";
    originY = "center";
  } else if (position === "top_right") {
    left = maxLeft;
    top = minTop;
    originX = "right";
    originY = "top";
  } else if (position === "bottom_right") {
    left = maxLeft;
    top = maxTop;
    originX = "right";
    originY = "bottom";
  } else if (position === "bottom_center") {
    left = (viewport.width - cardWidth) / 2;
    top = maxTop;
    originX = "center";
    originY = "bottom";
  } else {
    const anchorCenterX = anchor.left + anchor.width / 2;
    const anchorCenterY = anchor.top + anchor.height / 2;

    left = anchorCenterX - cardWidth / 2;
    if (left < minLeft) {
      left = minLeft;
      originX = "left";
    } else if (left > maxLeft) {
      left = maxLeft;
      originX = "right";
    }

    top = anchorCenterY - layoutHeight * 0.45;
    if (top < minTop) {
      top = minTop;
      originY = "top";
    } else if (top > maxTop) {
      top = maxTop;
      originY = "bottom";
    }
  }

  left = Math.min(Math.max(left, minLeft), maxLeft);
  top = Math.min(Math.max(top, minTop), maxTop);

  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(cardWidth),
    height: explicitHeight !== null ? Math.round(explicitHeight) : null,
    maxHeight: Math.round(availableHeight),
    originX,
    originY,
  };
}
