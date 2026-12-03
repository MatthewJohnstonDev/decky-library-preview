import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { FaImages, FaVolumeMute, FaVolumeUp } from "react-icons/fa";
import type { TrailerInfo, TrailerResolution } from "../types";
import {
  computeVideoFraming,
  detectBlackBarsFromRgba,
  mergeBlackBarSamples,
  type BlackBarInsets,
} from "../utils/videoFraming";

const ZERO_BARS: BlackBarInsets = { x: 0, y: 0 };
const BAR_SAMPLE_DELAYS_MS = [150, 650, 1500, 3000, 5000];
const BAR_SAMPLE_WIDTH = 96;

interface TrailerPlayerProps {
  trailer: TrailerInfo | null;
  posterCandidates: string[];
  screenshots?: string[];
  screenshotSlideshow?: boolean;
  fallbackTitle?: string;
  autoPlay: boolean;
  muted: boolean;
  muteShortcutLabel?: string | null;
  deckBadge?: { label: string; tone: "verified" | "playable" | "unsupported" } | null;
  protonBadge?: { label: string; tier: string } | null;
  volume: number;
  maxResolution: TrailerResolution;
  onReadyStateChange?: (state: "loading" | "ready" | "fallback") => void;
}

export const TrailerPlayer: React.FC<TrailerPlayerProps> = ({
  trailer,
  posterCandidates,
  screenshots,
  screenshotSlideshow = false,
  fallbackTitle,
  autoPlay,
  muted,
  muteShortcutLabel,
  deckBadge,
  protonBadge,
  volume,
  maxResolution,
  onReadyStateChange,
}) => {
  const mediaRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [videoSize, setVideoSize] = useState<{ width: number; height: number } | null>(
    null
  );
  const [detectedBars, setDetectedBars] = useState<BlackBarInsets>(ZERO_BARS);
  const [containerAspect, setContainerAspect] = useState<number | null>(null);
  const [posterIndex, setPosterIndex] = useState(0);
  const [slideIndex, setSlideIndex] = useState(0);

  const candidatesKey = posterCandidates.join("|");
  const slidesList =
    screenshots && screenshots.length > 1 ? screenshots : [];
  const slidesKey = slidesList.join("|");

  useEffect(() => {
    setPosterIndex(0);
  }, [candidatesKey]);

  useEffect(() => {
    setSlideIndex(0);
  }, [slidesKey]);

  const effectivePoster =
    posterIndex < posterCandidates.length ? posterCandidates[posterIndex] : null;
  const fallbackDirectUrl = trailer?.mp4Url || trailer?.webmUrl || null;
  const hasPlayableTrailer = Boolean(
    autoPlay && trailer && (trailer.hlsUrl || fallbackDirectUrl)
  );
  const showSlideshow =
    screenshotSlideshow && slidesList.length > 1 && (!hasPlayableTrailer || !isVideoReady);
  const activePosterUrl = showSlideshow
    ? slidesList[slideIndex % slidesList.length]
    : effectivePoster;

  useEffect(() => {
    if (!showSlideshow) return;
    const id = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % slidesList.length);
    }, 3200);
    return () => window.clearInterval(id);
  }, [showSlideshow, slidesList.length, slidesKey]);

  // Sync mute and volume without tearing down the stream
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
    video.volume = Math.max(0, Math.min(1, volume));
  }, [muted, volume]);

  // Measure actual rendered .dlp-media aspect ratio (adapts to manual height & max-height clamping)
  useLayoutEffect(() => {
    const el = mediaRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextAspect = rect.width / rect.height;
        setContainerAspect((prev) =>
          prev !== null && Math.abs(prev - nextAspect) < 0.01 ? prev : nextAspect
        );
      }
    };

    measure();

    const ResizeObs =
      el.ownerDocument?.defaultView?.ResizeObserver ??
      (typeof ResizeObserver !== "undefined" ? ResizeObserver : null);
    if (!ResizeObs) return;

    const ro = new ResizeObs(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasPlayableTrailer, videoSize?.width, videoSize?.height, detectedBars.x, detectedBars.y]);

  useEffect(() => {
    const video = videoRef.current;
    setIsVideoReady(false);
    setVideoSize(null);
    setDetectedBars(ZERO_BARS);

    if (!video || !hasPlayableTrailer || !trailer) {
      onReadyStateChange?.("fallback");
      return;
    }

    onReadyStateChange?.("loading");
    let cancelled = false;
    let canPlayFallbackTimer: number | null = null;
    let notifiedReady = false;
    let samplingStarted = false;
    const sampleTimers: number[] = [];
    const validBarSamples: BlackBarInsets[] = [];
    let sampleCanvas: HTMLCanvasElement | null = null;
    let sampleCtx: CanvasRenderingContext2D | null = null;

    const clearSampleTimers = () => {
      while (sampleTimers.length > 0) {
        const timerId = sampleTimers.pop();
        if (timerId !== undefined) {
          window.clearTimeout(timerId);
        }
      }
    };

    const syncVideoDimensions = () => {
      if (cancelled) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw >= 32 && vh >= 32) {
        setVideoSize((prev) =>
          prev && prev.width === vw && prev.height === vh
            ? prev
            : { width: vw, height: vh }
        );
      }
    };

    const sampleFrameForBars = () => {
      if (cancelled || video.readyState < 2) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw < 32 || vh < 32) return;

      const sampleW = BAR_SAMPLE_WIDTH;
      const sampleH = Math.max(
        24,
        Math.min(BAR_SAMPLE_WIDTH, Math.round((sampleW * vh) / vw))
      );

      try {
        if (!sampleCanvas) {
          const doc = video.ownerDocument || document;
          sampleCanvas = doc.createElement("canvas");
          sampleCtx = sampleCanvas.getContext("2d", {
            willReadFrequently: true,
          });
        }
        if (!sampleCanvas || !sampleCtx) return;
        if (sampleCanvas.width !== sampleW || sampleCanvas.height !== sampleH) {
          sampleCanvas.width = sampleW;
          sampleCanvas.height = sampleH;
        }
        sampleCtx.drawImage(video, 0, 0, sampleW, sampleH);
        const imageData = sampleCtx.getImageData(0, 0, sampleW, sampleH);
        const sample = detectBlackBarsFromRgba(imageData.data, sampleW, sampleH);
        if (!sample) return;

        validBarSamples.push(sample);
        const merged = mergeBlackBarSamples(validBarSamples);

        if (merged.x === 0 && merged.y === 0) {
          clearSampleTimers();
          setDetectedBars((prev) =>
            prev.x === 0 && prev.y === 0 ? prev : ZERO_BARS
          );
          return;
        }

        if (validBarSamples.length >= 2) {
          setDetectedBars((prev) =>
            Math.abs(prev.x - merged.x) < 0.005 &&
            Math.abs(prev.y - merged.y) < 0.005
              ? prev
              : merged
          );
        }
      } catch {
        // Canvas readback can fail on CORS-tainted direct streams; stop sampling gracefully
        clearSampleTimers();
      }
    };

    const scheduleBarSampling = () => {
      if (cancelled || samplingStarted) return;
      samplingStarted = true;
      for (const delayMs of BAR_SAMPLE_DELAYS_MS) {
        const timerId = window.setTimeout(() => {
          sampleFrameForBars();
        }, delayMs);
        sampleTimers.push(timerId);
      }
    };

    const notifyReady = () => {
      if (cancelled || notifiedReady) return;
      notifiedReady = true;
      if (canPlayFallbackTimer !== null) {
        window.clearTimeout(canPlayFallbackTimer);
        canPlayFallbackTimer = null;
      }
      syncVideoDimensions();
      setIsVideoReady(true);
      onReadyStateChange?.("ready");
      scheduleBarSampling();
    };

    const cleanupPlayer = () => {
      clearSampleTimers();
      sampleCanvas = null;
      sampleCtx = null;
      if (canPlayFallbackTimer !== null) {
        window.clearTimeout(canPlayFallbackTimer);
        canPlayFallbackTimer = null;
      }
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {
          // Ignore teardown errors
        }
        hlsRef.current = null;
      }
      try {
        video.pause();
        video.removeAttribute("src");
        video.load();
      } catch {
        // Ignore teardown errors
      }
    };

    const startDirectFallback = (url: string) => {
      if (cancelled) return;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.src = url;
      video.muted = muted;
      video.volume = Math.max(0, Math.min(1, volume));
      video.play().catch(() => {
        // Autoplay may be blocked if unmuted before user interaction
      });
    };

    const handlePlaying = () => {
      notifyReady();
    };

    const handleCanPlay = () => {
      if (cancelled) return;
      syncVideoDimensions();
      setIsVideoReady(true);
      if (canPlayFallbackTimer === null && !notifiedReady) {
        canPlayFallbackTimer = window.setTimeout(() => {
          canPlayFallbackTimer = null;
          notifyReady();
        }, 180);
      }
    };

    const handleVideoError = () => {
      if (cancelled) return;
      clearSampleTimers();
      setIsVideoReady(false);
      setVideoSize(null);
      setDetectedBars(ZERO_BARS);
      onReadyStateChange?.("fallback");
    };

    video.addEventListener("loadedmetadata", syncVideoDimensions);
    video.addEventListener("resize", syncVideoDimensions);
    video.addEventListener("playing", handlePlaying);
    video.addEventListener("canplay", handleCanPlay);
    video.addEventListener("error", handleVideoError);
    video.muted = muted;
    video.volume = Math.max(0, Math.min(1, volume));

    if (trailer.hlsUrl && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: false,
        capLevelToPlayerSize: true,
        startLevel: 0,
        maxBufferLength: 10,
        maxMaxBufferLength: 20,
      });
      hlsRef.current = hls;

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        if (cancelled) return;
        if (data.levels && data.levels.length > 0) {
          let bestIndex = 0;
          let bestHeight = 0;
          for (let i = 0; i < data.levels.length; i += 1) {
            const h = data.levels[i].height || 0;
            if (h > 0 && h <= maxResolution && h >= bestHeight) {
              bestHeight = h;
              bestIndex = i;
            }
          }
          hls.autoLevelCapping = bestIndex;
          hls.currentLevel = bestIndex;
        }
        video.play().catch(() => {
          // Ignore autoplay promise rejections
        });
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (cancelled || !data.fatal) return;
        if (fallbackDirectUrl) {
          startDirectFallback(fallbackDirectUrl);
        } else {
          hls.destroy();
          hlsRef.current = null;
          clearSampleTimers();
          setIsVideoReady(false);
          setVideoSize(null);
          setDetectedBars(ZERO_BARS);
          onReadyStateChange?.("fallback");
        }
      });

      hls.attachMedia(video);
      hls.loadSource(trailer.hlsUrl);
    } else if (
      trailer.hlsUrl &&
      video.canPlayType("application/vnd.apple.mpegurl")
    ) {
      startDirectFallback(trailer.hlsUrl);
    } else if (fallbackDirectUrl) {
      startDirectFallback(fallbackDirectUrl);
    } else {
      onReadyStateChange?.("fallback");
    }

    return () => {
      cancelled = true;
      video.removeEventListener("loadedmetadata", syncVideoDimensions);
      video.removeEventListener("resize", syncVideoDimensions);
      video.removeEventListener("playing", handlePlaying);
      video.removeEventListener("canplay", handleCanPlay);
      video.removeEventListener("error", handleVideoError);
      cleanupPlayer();
    };
  }, [
    hasPlayableTrailer,
    trailer?.hlsUrl,
    trailer?.mp4Url,
    trailer?.webmUrl,
    maxResolution,
  ]);

  const framing =
    hasPlayableTrailer && videoSize
      ? computeVideoFraming({
          videoWidth: videoSize.width,
          videoHeight: videoSize.height,
          containerAspectRatio: containerAspect,
          bars: detectedBars,
        })
      : null;

  return (
    <div
      ref={mediaRef}
      className="dlp-media"
      style={
        framing
          ? ({
              "--dlp-media-aspect": String(framing.mediaAspectRatio),
            } as React.CSSProperties)
          : undefined
      }
    >
      {activePosterUrl ? (
        <img
          className="dlp-poster"
          src={activePosterUrl}
          alt=""
          draggable={false}
          onError={() => {
            if (!showSlideshow) {
              setPosterIndex((prev) => prev + 1);
            }
          }}
        />
      ) : (
        <div className="dlp-poster-fallback">
          <span>{fallbackTitle || ""}</span>
        </div>
      )}
      {hasPlayableTrailer && (
        <video
          ref={videoRef}
          className={`dlp-video ${isVideoReady ? "dlp-video-ready" : ""}`}
          style={
            framing && framing.videoScale > 1.005
              ? { transform: `scale(${framing.videoScale})` }
              : undefined
          }
          playsInline
          autoPlay
          loop
          muted={muted}
          preload="auto"
        />
      )}
      {(deckBadge || protonBadge) && (
        <div className="dlp-compat-overlay">
          {deckBadge && (
            <span
              className={`dlp-deck-badge dlp-deck-badge-${deckBadge.tone}`}
              title={deckBadge.label}
              aria-label={deckBadge.label}
            >
              {deckBadge.tone === "verified" ? (
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M6.5 12.4 L10.2 16 L17.6 8.4"
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth="2.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : deckBadge.tone === "playable" ? (
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="7.2" r="1.7" fill="#12161c" />
                  <rect x="10.5" y="10.6" width="3" height="7.4" rx="1.3" fill="#12161c" />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="6.5" fill="none" stroke="#d8dfe6" strokeWidth="2.2" />
                  <line
                    x1="7.4"
                    y1="16.6"
                    x2="16.6"
                    y2="7.4"
                    stroke="#d8dfe6"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                </svg>
              )}
            </span>
          )}
          {protonBadge && (
            <span
              className={`dlp-proton-badge dlp-proton-${protonBadge.tier}`}
              title={protonBadge.label}
              aria-label={protonBadge.label}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="2.2" fill="currentColor" />
                <ellipse
                  cx="12"
                  cy="12"
                  rx="9.2"
                  ry="4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  transform="rotate(30 12 12)"
                />
                <ellipse
                  cx="12"
                  cy="12"
                  rx="9.2"
                  ry="4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  transform="rotate(-30 12 12)"
                />
              </svg>
              <span>{protonBadge.tier.toUpperCase()}</span>
            </span>
          )}
        </div>
      )}
      {hasPlayableTrailer && isVideoReady ? (
        <div className="dlp-trailer-badge">
          <span className="dlp-live-dot" />
          {muted ? <FaVolumeMute size={10} /> : <FaVolumeUp size={10} />}
          <span>{muted ? "Muted" : "Audio"}</span>
          {muteShortcutLabel && (
            <span className="dlp-badge-key">{muteShortcutLabel}</span>
          )}
        </div>
      ) : showSlideshow ? (
        <div className="dlp-trailer-badge">
          <FaImages size={10} />
          <span>
            {(slideIndex % slidesList.length) + 1}/{slidesList.length}
          </span>
        </div>
      ) : null}
    </div>
  );
};
