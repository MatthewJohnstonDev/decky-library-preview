export const DEFAULT_MEDIA_ASPECT_RATIO = 16 / 9;
export const MIN_MEDIA_ASPECT_RATIO = 4 / 3;
export const MAX_MEDIA_ASPECT_RATIO = 2.4;
export const MAX_VIDEO_CROP_SCALE = 1.45;

export interface BlackBarInsets {
  /** Symmetric horizontal bar fraction on each side (0..0.25). */
  x: number;
  /** Symmetric vertical bar fraction on each side (0..0.25). */
  y: number;
}

export interface VideoFramingInput {
  videoWidth: number;
  videoHeight: number;
  /** Actual rendered media container aspect ratio (width / height), if measured. */
  containerAspectRatio?: number | null;
  bars?: BlackBarInsets | null;
}

export interface VideoFramingResult {
  /** Target CSS aspect-ratio for the .dlp-media container in auto-height mode. */
  mediaAspectRatio: number;
  /** Uniform CSS scale factor for the <video> element to crop baked-in black bars. */
  videoScale: number;
}

const DARK_CHANNEL_THRESHOLD = 22;
const BAR_LINE_DARK_RATIO = 0.97;
const MIN_BAR_FRACTION = 0.035;
const MAX_BAR_FRACTION = 0.25;
const MAX_SCAN_FRACTION = 0.3;
const BAR_BLEED_PADDING = 0.005;
const MIN_ACTIVE_NON_DARK_RATIO = 0.25;

export function clampMediaAspectRatio(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return DEFAULT_MEDIA_ASPECT_RATIO;
  }
  return Math.min(
    MAX_MEDIA_ASPECT_RATIO,
    Math.max(MIN_MEDIA_ASPECT_RATIO, ratio)
  );
}

function clampBarFraction(value: number): number {
  if (!Number.isFinite(value) || value < MIN_BAR_FRACTION) {
    return 0;
  }
  return Math.min(MAX_BAR_FRACTION, value);
}

/**
 * Inspect a downscaled RGBA video frame for symmetric baked-in letterbox or pillarbox
 * black bars. Returns null if the frame is too dark (e.g. fade-in or logo on black)
 * so dark transitions do not cause false cropping.
 */
export function detectBlackBarsFromRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number
): BlackBarInsets | null {
  if (
    width < 16 ||
    height < 16 ||
    data.length < width * height * 4
  ) {
    return null;
  }

  const isDarkPixel = (x: number, y: number): boolean => {
    const idx = (y * width + x) * 4;
    return (
      data[idx] <= DARK_CHANNEL_THRESHOLD &&
      data[idx + 1] <= DARK_CHANNEL_THRESHOLD &&
      data[idx + 2] <= DARK_CHANNEL_THRESHOLD
    );
  };

  const isDarkRow = (y: number): boolean => {
    let darkCount = 0;
    for (let x = 0; x < width; x += 1) {
      if (isDarkPixel(x, y)) darkCount += 1;
    }
    return darkCount / width >= BAR_LINE_DARK_RATIO;
  };

  const isDarkCol = (x: number): boolean => {
    let darkCount = 0;
    for (let y = 0; y < height; y += 1) {
      if (isDarkPixel(x, y)) darkCount += 1;
    }
    return darkCount / height >= BAR_LINE_DARK_RATIO;
  };

  const maxScanY = Math.floor(height * MAX_SCAN_FRACTION);
  const maxScanX = Math.floor(width * MAX_SCAN_FRACTION);

  let topRows = 0;
  while (topRows < maxScanY && isDarkRow(topRows)) {
    topRows += 1;
  }

  let bottomRows = 0;
  while (bottomRows < maxScanY && isDarkRow(height - 1 - bottomRows)) {
    bottomRows += 1;
  }

  let leftCols = 0;
  while (leftCols < maxScanX && isDarkCol(leftCols)) {
    leftCols += 1;
  }

  let rightCols = 0;
  while (rightCols < maxScanX && isDarkCol(width - 1 - rightCols)) {
    rightCols += 1;
  }

  // Reject frames where most of the canvas is black (fade-in, fade-out, black screen)
  const activeStartX = leftCols;
  const activeEndX = width - rightCols;
  const activeStartY = topRows;
  const activeEndY = height - bottomRows;
  const activeWidth = activeEndX - activeStartX;
  const activeHeight = activeEndY - activeStartY;

  if (activeWidth < width * 0.4 || activeHeight < height * 0.4) {
    return null;
  }

  let nonDarkActive = 0;
  const activePixels = activeWidth * activeHeight;
  for (let y = activeStartY; y < activeEndY; y += 1) {
    for (let x = activeStartX; x < activeEndX; x += 1) {
      if (!isDarkPixel(x, y)) {
        nonDarkActive += 1;
      }
    }
  }

  if (nonDarkActive / activePixels < MIN_ACTIVE_NON_DARK_RATIO) {
    return null;
  }

  const maxAsymmetryY = Math.max(2, Math.round(height * 0.04));
  const maxAsymmetryX = Math.max(2, Math.round(width * 0.04));

  let yBar = 0;
  if (Math.abs(topRows - bottomRows) <= maxAsymmetryY) {
    const rawY = Math.min(topRows, bottomRows) / height;
    if (rawY >= MIN_BAR_FRACTION) {
      yBar = clampBarFraction(rawY + BAR_BLEED_PADDING);
    }
  }

  let xBar = 0;
  if (Math.abs(leftCols - rightCols) <= maxAsymmetryX) {
    const rawX = Math.min(leftCols, rightCols) / width;
    if (rawX >= MIN_BAR_FRACTION) {
      xBar = clampBarFraction(rawX + BAR_BLEED_PADDING);
    }
  }

  return { x: xBar, y: yBar };
}

/**
 * Conservatively merge multiple frame samples by taking the minimum detected bar on
 * each axis, so a single dark scene never triggers cropping if another frame uses
 * the full picture.
 */
export function mergeBlackBarSamples(samples: BlackBarInsets[]): BlackBarInsets {
  if (samples.length === 0) {
    return { x: 0, y: 0 };
  }

  let minX = samples[0].x;
  let minY = samples[0].y;
  for (let i = 1; i < samples.length; i += 1) {
    if (samples[i].x < minX) minX = samples[i].x;
    if (samples[i].y < minY) minY = samples[i].y;
  }

  return {
    x: clampBarFraction(minX),
    y: clampBarFraction(minY),
  };
}

/**
 * Compute the ideal media container aspect ratio and uniform video scale factor
 * so that videos fill the card cleanly without letterboxing or pillarboxing.
 */
export function computeVideoFraming({
  videoWidth,
  videoHeight,
  containerAspectRatio,
  bars,
}: VideoFramingInput): VideoFramingResult {
  if (
    !Number.isFinite(videoWidth) ||
    !Number.isFinite(videoHeight) ||
    videoWidth < 32 ||
    videoHeight < 32
  ) {
    return {
      mediaAspectRatio: DEFAULT_MEDIA_ASPECT_RATIO,
      videoScale: 1,
    };
  }

  const videoAspect = videoWidth / videoHeight;
  const barX = clampBarFraction(bars?.x ?? 0);
  const barY = clampBarFraction(bars?.y ?? 0);
  const activeFracX = 1 - 2 * barX;
  const activeFracY = 1 - 2 * barY;

  const activeAspect = videoAspect * (activeFracX / activeFracY);
  const mediaAspectRatio = clampMediaAspectRatio(activeAspect);

  if (barX === 0 && barY === 0) {
    return {
      mediaAspectRatio,
      videoScale: 1,
    };
  }

  const effectiveContainerAspect =
    containerAspectRatio &&
    Number.isFinite(containerAspectRatio) &&
    containerAspectRatio > 0
      ? containerAspectRatio
      : mediaAspectRatio;

  let rawScale: number;
  if (videoAspect >= effectiveContainerAspect) {
    rawScale = Math.max(
      1 / activeFracY,
      effectiveContainerAspect / (videoAspect * activeFracX)
    );
  } else {
    rawScale = Math.max(
      1 / activeFracX,
      videoAspect / (effectiveContainerAspect * activeFracY)
    );
  }

  const videoScale = Math.min(
    MAX_VIDEO_CROP_SCALE,
    Math.max(1, Number.isFinite(rawScale) ? rawScale : 1)
  );

  return {
    mediaAspectRatio,
    videoScale: videoScale < 1.005 ? 1 : Number(videoScale.toFixed(4)),
  };
}
