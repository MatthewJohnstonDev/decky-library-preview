import { useEffect, useState } from "react";

const SAMPLE_WIDTH = 32;
const SAMPLE_HEIGHT = 16;
const HUE_BUCKETS = 12;
// Keep every tint dark enough for the inspector's light text, whatever the artwork looks like.
const TINT_LIGHTNESS = 0.3;
const MAX_TINT_SATURATION = 0.48;
const MAX_TINT_LUMINANCE = 0.07;

function luminance(rgb: readonly number[]): number {
  const [r, g, b] = rgb.map(channel => (channel / 255) ** 2.2);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * A muted, dark version of the artwork's most prominent hue, or null for transparent artwork.
 * Averaging every pixel would turn most covers brown, so only the strongest group of hues counts.
 */
export function tintFromPixels(pixels: ArrayLike<number>): string | null {
  const buckets = Array.from({ length: HUE_BUCKETS }, () => ({ weight: 0, x: 0, y: 0, saturation: 0 }));
  let opaque = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    opaque++;
    const r = pixels[i] / 255, g = pixels[i + 1] / 255, b = pixels[i + 2] / 255;
    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    if (chroma < 0.04) continue;
    const sector = max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
    const angle = sector * Math.PI / 3;
    const bucket = buckets[Math.floor(sector / 6 * HUE_BUCKETS) % HUE_BUCKETS];
    bucket.weight += chroma;
    bucket.x += Math.cos(angle) * chroma;
    bucket.y += Math.sin(angle) * chroma;
    bucket.saturation += chroma / max * chroma;
  }
  if (!opaque) return null;

  const main = buckets.reduce((best, bucket) => bucket.weight > best.weight ? bucket : best);
  // Mostly grey artwork stays close to grey instead of taking the colour of one small detail.
  const presence = Math.min(1, main.weight / opaque * 8);
  const saturation = main.weight ? Math.min(MAX_TINT_SATURATION, main.saturation / main.weight * presence) : 0;
  const hue = (Math.atan2(main.y, main.x) * 6 / Math.PI + 12) % 12;
  const channel = (offset: number) => {
    const k = (offset + hue) % 12;
    return 255 * (TINT_LIGHTNESS - saturation * TINT_LIGHTNESS * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  const rgb = [channel(0), channel(8), channel(4)];
  const dim = Math.min(1, (MAX_TINT_LUMINANCE / luminance(rgb)) ** (1 / 2.2));
  return `rgb(${rgb.map(value => Math.round(value * dim)).join(", ")})`;
}

function sampleArtwork(image: HTMLImageElement): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_WIDTH;
  canvas.height = SAMPLE_HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(image, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
  // Throws for artwork from another site, which is still fine to show but not to read.
  return tintFromPixels(context.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data);
}

/**
 * The tint for the first artwork that can be read, or null for the neutral background. Pass null
 * while the artwork is still being chosen, which keeps the last tint so browsing doesn't flicker.
 */
export function useArtworkTint(candidates: readonly string[] | null): string | null {
  const [tint, setTint] = useState<string | null>(null);
  const key = candidates?.join("|");

  useEffect(() => {
    if (!candidates) return;
    let cancelled = false;
    const image = new Image();
    const tryArtwork = (index: number) => {
      if (cancelled) return;
      if (index >= candidates.length) {
        setTint(null);
        return;
      }
      image.onerror = () => tryArtwork(index + 1);
      image.onload = () => {
        if (cancelled) return;
        let next: string | null = null;
        try {
          next = sampleArtwork(image);
        } catch {
          // Try artwork Steam serves itself.
        }
        if (next) setTint(next);
        else tryArtwork(index + 1);
      };
      image.src = candidates[index];
    };
    tryArtwork(0);
    return () => {
      cancelled = true;
      image.onload = image.onerror = null;
    };
  }, [key]);

  return tint;
}
