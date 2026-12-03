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
 * Compute the target CSS aspect-ratio for the .dlp-media container from the video's
 * intrinsic dimensions without scaling or cropping the video itself.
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
  return clampMediaAspectRatio(videoWidth / videoHeight);
}
