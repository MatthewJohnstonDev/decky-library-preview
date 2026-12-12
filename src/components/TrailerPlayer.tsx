import React, { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { FaImages, FaVolumeMute, FaVolumeUp } from "react-icons/fa";
import type { TrailerInfo, TrailerResolution } from "../types";
import { computeMediaAspectRatio, trailerLevelCap } from "../utils/videoFraming";

interface TrailerPlayerProps {
  trailer: TrailerInfo | null;
  trailerLabel: string | null;
  posterCandidates: string[];
  screenshots: string[];
  slideStart: number;
  reduceMotion: boolean;
  fallbackTitle?: string;
  muted: boolean;
  muteShortcutLabel?: string | null;
  deckBadge?: { label: string; tone: "verified" | "playable" | "unsupported" } | null;
  protonBadge?: { label: string; tier: string } | null;
  volume: number;
  maxResolution: TrailerResolution;
  docked?: boolean;
  onReadyStateChange?: (state: "loading" | "ready" | "fallback") => void;
}

export const TrailerPlayer: React.FC<TrailerPlayerProps> = ({
  trailer,
  trailerLabel,
  posterCandidates,
  screenshots: slidesList,
  slideStart,
  reduceMotion,
  fallbackTitle,
  muted,
  muteShortcutLabel,
  deckBadge,
  protonBadge,
  volume,
  maxResolution,
  docked = false,
  onReadyStateChange,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [videoAspectRatio, setVideoAspectRatio] = useState<number | null>(null);
  const [posterIndex, setPosterIndex] = useState(0);
  const [slideOffset, setSlideOffset] = useState(0);
  const slideIndex = slideStart + slideOffset;
  const [badgeFaded, setBadgeFaded] = useState(false);

  const activeTrailer = trailer;
  const candidatesKey = posterCandidates.join("|");
  const slidesKey = slidesList.join("|");

  useEffect(() => {
    setPosterIndex(0);
  }, [candidatesKey]);

  useEffect(() => {
    setSlideOffset(0);
  }, [slidesKey, reduceMotion, trailer]);

  const effectivePoster =
    posterIndex < posterCandidates.length ? posterCandidates[posterIndex] : null;
  const fallbackDirectUrl = activeTrailer?.mp4Url || activeTrailer?.webmUrl || null;
  const hasPlayableTrailer = Boolean(
    activeTrailer && (activeTrailer.hlsUrl || fallbackDirectUrl)
  );
  const showSlideshow = slidesList.length > 0 && (!hasPlayableTrailer || !isVideoReady);
  const activePosterUrl = showSlideshow
    ? slidesList[slideIndex % slidesList.length]
    : effectivePoster;

  // Auto-fade the video audio/trailer badge after 2.4s so the trailer breathes cleanly;
  // resurface briefly whenever mute state, trailer, or media mode changes.
  useEffect(() => {
    if (!hasPlayableTrailer || !isVideoReady) {
      setBadgeFaded(false);
      return;
    }
    setBadgeFaded(false);
    const id = window.setTimeout(() => {
      setBadgeFaded(true);
    }, 2400);
    return () => window.clearTimeout(id);
  }, [hasPlayableTrailer, isVideoReady, muted, activeTrailer?.hlsUrl, fallbackDirectUrl]);

  useEffect(() => {
    if (reduceMotion || !showSlideshow || slidesList.length <= 1) return;
    const id = window.setInterval(() => {
      setSlideOffset((prev) => (prev + 1) % slidesList.length);
    }, 3000);
    return () => window.clearInterval(id);
  }, [reduceMotion, showSlideshow, slidesList.length, slidesKey, slideStart]);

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

    if (!video || !hasPlayableTrailer || !activeTrailer) {
      onReadyStateChange?.("fallback");
      return;
    }

    onReadyStateChange?.("loading");
    let cancelled = false;
    let playerResize: ResizeObserver | undefined;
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
      playerResize?.disconnect();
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
      playerResize?.disconnect();
      if (cancelled) return;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.src = url;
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

    if (activeTrailer.hlsUrl && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: typeof Worker !== "undefined",
        autoStartLoad: false,
        startLevel: 0,
        maxBufferLength: 6,
        maxMaxBufferLength: 10,
        maxBufferSize: 3 * 1024 * 1024,
      });
      hlsRef.current = hls;

      // Steam renders the video in another window. Use its own resize observer
      // and combine the size and user caps without forcing manual playback.
      const playerWindow = video.ownerDocument.defaultView;
      const applyCap = () => {
        if (cancelled || hlsRef.current !== hls || !hls.levels.length) return;
        const height = video.clientHeight * (playerWindow?.devicePixelRatio || 1);
        hls.autoLevelCapping = trailerLevelCap(hls.levels, maxResolution, height);
      };
      hls.on(Hls.Events.LEVELS_UPDATED, applyCap);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;
        applyCap();
        const Resize = playerWindow?.ResizeObserver;
        if (Resize && hls.levels.length > 1 && !playerResize) {
          playerResize = new Resize(applyCap);
          playerResize.observe(video);
        }
        hls.startLoad();
        video.play().catch(() => {
          // Ignore autoplay promise rejections
        });
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (cancelled || !data.fatal) return;
        playerResize?.disconnect();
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
      hls.loadSource(activeTrailer.hlsUrl);
    } else if (
      activeTrailer.hlsUrl &&
      video.canPlayType("application/vnd.apple.mpegurl")
    ) {
      startDirectFallback(activeTrailer.hlsUrl);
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
    activeTrailer?.hlsUrl,
    activeTrailer?.mp4Url,
    activeTrailer?.webmUrl,
    maxResolution,
  ]);

  return (
    <div
      className="dlp-media"
      style={
        !docked && hasPlayableTrailer && videoAspectRatio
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
                <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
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
                <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="7.2" r="1.7" fill="#12161c" />
                  <rect x="10.5" y="10.6" width="3" height="7.4" rx="1.3" fill="#12161c" />
                </svg>
              ) : (
                <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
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
              <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden="true">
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
        <div
          className={`dlp-trailer-badge${
            badgeFaded ? " dlp-trailer-badge-faded" : ""
          }`}
        >
          <span className="dlp-live-dot" />
          {muted ? <FaVolumeMute size={10} /> : <FaVolumeUp size={10} />}
          <span>{trailerLabel || (muted ? "Muted" : "Audio")}</span>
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
