import React, { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { FaImages, FaVolumeMute, FaVolumeUp } from "react-icons/fa";
import type { TrailerInfo, TrailerResolution } from "../types";
import { computeMediaAspectRatio } from "../utils/videoFraming";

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
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [videoAspectRatio, setVideoAspectRatio] = useState<number | null>(null);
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

  useEffect(() => {
    const video = videoRef.current;
    setIsVideoReady(false);
    setVideoAspectRatio(null);

    if (!video || !hasPlayableTrailer || !trailer) {
      onReadyStateChange?.("fallback");
      return;
    }

    onReadyStateChange?.("loading");
    let cancelled = false;
    let canPlayFallbackTimer: number | null = null;
    let notifiedReady = false;

    const syncVideoAspectRatio = () => {
      if (cancelled) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw >= 32 && vh >= 32) {
        const nextAspect = computeMediaAspectRatio(vw, vh);
        setVideoAspectRatio((prev) =>
          prev !== null && Math.abs(prev - nextAspect) < 0.005 ? prev : nextAspect
        );
      }
    };

    const notifyReady = () => {
      if (cancelled || notifiedReady) return;
      notifiedReady = true;
      if (canPlayFallbackTimer !== null) {
        window.clearTimeout(canPlayFallbackTimer);
        canPlayFallbackTimer = null;
      }
      syncVideoAspectRatio();
      setIsVideoReady(true);
      onReadyStateChange?.("ready");
    };

    const cleanupPlayer = () => {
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
      syncVideoAspectRatio();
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
      setIsVideoReady(false);
      setVideoAspectRatio(null);
      onReadyStateChange?.("fallback");
    };

    video.addEventListener("loadedmetadata", syncVideoAspectRatio);
    video.addEventListener("resize", syncVideoAspectRatio);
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
          setIsVideoReady(false);
          setVideoAspectRatio(null);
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
      video.removeEventListener("loadedmetadata", syncVideoAspectRatio);
      video.removeEventListener("resize", syncVideoAspectRatio);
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

  return (
    <div
      className="dlp-media"
      style={
        hasPlayableTrailer && videoAspectRatio
          ? ({
              "--dlp-media-aspect": String(videoAspectRatio),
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
