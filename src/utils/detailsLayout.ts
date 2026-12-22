export const DETAILS_SCROLL_EVENT = "dlp-scroll-details";

export interface DetailsHeights {
  /** Space below the player. */
  available: number;
  /** Everything except the description. */
  fixed: number;
  description: number;
  /** The least description worth scrolling on its own. */
  minDescription: number;
}

// Ignore rounding and the description's own bottom padding.
const MIN_OVERFLOW_PX = 4;

/**
 * Keep the title, ratings and playtimes in place and scroll only the description. When that would
 * leave too little of it to read, or the fixed parts don't fit either, scroll everything together.
 */
export function detailsLayout({ available, fixed, description, minDescription }: DetailsHeights) {
  if (!(available > 0)) return { pinned: true, overflow: 0 };
  const overflow = Math.max(0, Math.ceil(fixed + description - available));
  return {
    pinned: available - fixed >= Math.min(description, minDescription),
    overflow: overflow > MIN_OVERFLOW_PX ? overflow : 0,
  };
}
