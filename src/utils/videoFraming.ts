export const DEFAULT_MEDIA_ASPECT_RATIO = 16 / 9;
export const MIN_MEDIA_ASPECT_RATIO = 1;
export const MAX_MEDIA_ASPECT_RATIO = 2.5;

/**
 * Clamp a video aspect ratio (width / height) to sane card bounds while preserving
 * all common trailer ratios (1:1, 4:3, 16:10, 16:9, 21:9, 2.39:1).
 */
export function clampMediaAspectRatio(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return DEFAULT_MEDIA_ASPECT_RATIO;
  }
  return Math.min(
    MAX_MEDIA_ASPECT_RATIO,
    Math.max(MIN_MEDIA_ASPECT_RATIO, ratio)
  );
}

/**
 * Use the intrinsic ratio even for portrait and ultra-wide videos.
 */
export function computeMediaAspectRatio(
  videoWidth: number,
  videoHeight: number
): number {
  if (
    !Number.isFinite(videoWidth) ||
    !Number.isFinite(videoHeight) ||
    videoWidth < 32 ||
    videoHeight < 32
  ) {
    return DEFAULT_MEDIA_ASPECT_RATIO;
  }
  return videoWidth / videoHeight;
}

// Leave room for a few readable lines even on a short display, and cap portrait/tall trailers
// near half the inspector height so title, badges and reviews remain visible.
const MIN_DETAILS_HEIGHT = 96;
const MAX_TALL_MEDIA_HEIGHT_RATIO = 0.5;

export function mediaFrameSize(width: number, height: number, aspect: number | null) {
  const ratio = aspect && Number.isFinite(aspect) && aspect > 0 ? aspect : DEFAULT_MEDIA_ASPECT_RATIO;
  const detailsCap = Math.max(0, height - MIN_DETAILS_HEIGHT);
  const maxHeight = ratio < 1 ? Math.min(detailsCap, height * MAX_TALL_MEDIA_HEIGHT_RATIO) : detailsCap;
  const frameWidth = Math.min(width, maxHeight * ratio);
  return { width: frameWidth, height: frameWidth / ratio };
}

/** HLS levels are ordered by resolution. Keep the smallest rendition that
 * fills the physical player, bounded by the configured height. */
export function trailerLevelCap(
  levels: readonly { height: number }[],
  maxResolution: number,
  playerHeight: number
): number {
  let cap = 0;
  let sufficientHeight = Infinity;
  for (let i = 0; i < levels.length; i++) {
    const height = levels[i].height;
    if (!height || height > maxResolution || height > sufficientHeight) continue;
    cap = i;
    if (playerHeight > 0 && height >= playerHeight) sufficientHeight = height;
  }
  return cap;
}
