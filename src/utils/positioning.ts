import type {
  CardPositionMode,
  DockSide,
  PositionedRect,
  RectBox,
  ViewportSize,
} from "../types";

export interface PositioningOptions {
  cardWidth: number;
  splitWidth?: number;
  dockWidth?: number;
  cardHeight?: number;
  position?: CardPositionMode;
  previousDockSide?: DockSide | null;
  descriptionLines?: number;
  estimatedHeight?: number;
  topSafeMargin?: number;
  bottomSafeMargin?: number;
  horizontalMargin?: number;
}

const DEFAULT_TOP_SAFE_MARGIN = 48;
const DEFAULT_BOTTOM_SAFE_MARGIN = 48;
const DEFAULT_HORIZONTAL_MARGIN = 16;
const BESIDE_CARD_GAP = 14;
const DOCK_DEFAULT_HEIGHT = 212;
const SPLIT_DEFAULT_WIDTH = 380;
const SPLIT_MIN_WIDTH = 280;
const DOCK_FLIP_TOP_RATIO = 0.55;
const DOCK_FLIP_BOTTOM_RATIO = 0.45;

export function isSplitPosition(position: CardPositionMode | undefined): boolean {
  return position === "split_right";
}

export function isDockedPosition(position: CardPositionMode | undefined): boolean {
  return (
    position === "dock_auto" ||
    position === "dock_bottom" ||
    position === "dock_top"
  );
}

export function isStickyPanelPosition(position: CardPositionMode | undefined): boolean {
  return isSplitPosition(position) || isDockedPosition(position);
}

/**
 * Choose top or bottom dock side using anchor vertical midpoint with a central
 * deadband [45%, 55%] of viewport height. Because the two flip thresholds are
 * strictly separated, this is mathematically immune to top<->bottom oscillation
 * even when a tall game card sits right in the middle of an 800p screen.
 */
export function resolveDockSide(
  anchor: RectBox,
  viewport: ViewportSize,
  _dockHeight: number,
  position: CardPositionMode,
  previousDockSide?: DockSide | null,
  _topSafe = DEFAULT_TOP_SAFE_MARGIN,
  _bottomSafe = DEFAULT_BOTTOM_SAFE_MARGIN
): DockSide {
  if (position === "dock_top") return "top";
  if (position === "dock_bottom") return "bottom";

  const vh = Math.max(1, viewport.height);
  const anchorCenterY = anchor.top + anchor.height / 2;
  const centerRatio = anchorCenterY / vh;

  if (centerRatio >= DOCK_FLIP_TOP_RATIO) {
    return "top";
  }
  if (centerRatio <= DOCK_FLIP_BOTTOM_RATIO) {
    return "bottom";
  }
  return previousDockSide ?? "bottom";
}

/**
 * Compute viewport-clamped coordinates for either the Docked Wide Bar or classic floating card.
 * Respects SteamOS top header (~48px) and bottom footer bar (~48px).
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

  const availableHeight = Math.max(200, viewport.height - topSafe - bottomSafe);

  if (isSplitPosition(position)) {
    const maxSplitWidth = Math.max(SPLIT_MIN_WIDTH, Math.round(viewport.width * 0.5));
    const width = Math.min(
      Math.max(SPLIT_MIN_WIDTH, options.splitWidth ?? SPLIT_DEFAULT_WIDTH),
      maxSplitWidth
    );
    return {
      left: Math.round(viewport.width - width),
      top: Math.round(topSafe),
      width: Math.round(width),
      height: Math.round(availableHeight),
      maxHeight: Math.round(availableHeight),
      originX: "right",
      originY: "center",
      layoutMode: "split",
    };
  }

  if (isDockedPosition(position)) {
    const maxDockWidth = Math.max(520, viewport.width - sideMargin * 2);
    const desiredDockWidth = options.dockWidth ?? 840;
    const width = Math.min(Math.max(520, desiredDockWidth), maxDockWidth);
    const height = Math.min(DOCK_DEFAULT_HEIGHT, availableHeight);
    const dockSide = resolveDockSide(
      anchor,
      viewport,
      height,
      position,
      options.previousDockSide,
      topSafe,
      bottomSafe
    );
    const left = Math.round((viewport.width - width) / 2);
    const top =
      dockSide === "top"
        ? Math.round(topSafe + 6)
        : Math.round(viewport.height - bottomSafe - height - 6);

    return {
      left,
      top,
      width: Math.round(width),
      height: Math.round(height),
      maxHeight: Math.round(height),
      originX: "center",
      originY: dockSide,
      layoutMode: "docked",
      dockSide,
    };
  }

  const maxAllowedWidth = Math.max(280, viewport.width - sideMargin * 2);
  const cardWidth = Math.min(Math.max(280, options.cardWidth), maxAllowedWidth);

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
  } else if (position === "beside_card") {
    const spaceRight = viewport.width - sideMargin - (anchor.right + BESIDE_CARD_GAP);
    const spaceLeft = anchor.left - BESIDE_CARD_GAP - sideMargin;
    if (spaceRight >= cardWidth || spaceRight >= spaceLeft) {
      left = anchor.right + BESIDE_CARD_GAP;
      originX = "left";
    } else {
      left = anchor.left - BESIDE_CARD_GAP - cardWidth;
      originX = "right";
    }
    const anchorCenterY = anchor.top + anchor.height / 2;
    top = anchorCenterY - layoutHeight / 2;
    if (top < minTop) {
      top = minTop;
      originY = "top";
    } else if (top > maxTop) {
      top = maxTop;
      originY = "bottom";
    }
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
    layoutMode: "floating",
  };
}
