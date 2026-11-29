import React, { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { FaImages, FaVolumeMute, FaVolumeUp } from "react-icons/fa";
import type { TrailerInfo, TrailerResolution } from "../types";

interface TrailerPlayerProps {
  trailer: TrailerInfo | null;
  posterCandidates: string[];
  screenshots?: string[];
  screenshotSlideshow?: boolean;
  fallbackTitle?: string;
  autoPlay: boolean;
  muted: boolean;
  muteShortcutLabel?: string | null;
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
  volume,
  maxResolution,
  onReadyStateChange,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [isVideoReady, setIsVideoReady] = useState(false);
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

    if (!video || !hasPlayableTrailer || !trailer) {
      onReadyStateChange?.("fallback");
      return;
    }

    onReadyStateChange?.("loading");
    let cancelled = false;
    let canPlayFallbackTimer: number | null = null;
    let notifiedReady = false;

    const notifyReady = () => {
      if (cancelled || notifiedReady) return;
      notifiedReady = true;
      if (canPlayFallbackTimer !== null) {
        window.clearTimeout(canPlayFallbackTimer);
        canPlayFallbackTimer = null;
      }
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
      onReadyStateChange?.("fallback");
    };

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
    <div className="dlp-media">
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
      <div className="dlp-media-scrim" />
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
