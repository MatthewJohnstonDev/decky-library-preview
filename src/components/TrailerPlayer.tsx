import React, { useEffect, useRef, useState } from "react";
import Hls, {
  type HlsConfig,
  type Loader,
  type LoaderCallbacks,
  type LoaderConfiguration,
  type LoaderStats,
  type PlaylistLoaderContext,
} from "hls.js";
import { FaImages, FaVolumeMute, FaVolumeUp } from "react-icons/fa";
import type { TrailerInfo, TrailerResolution } from "../types";
import {
  dashMpdToHlsPlaylists,
  resolveDashAv1Url,
  selectTrailerSources,
} from "../utils/dashToHls";
import { computeMediaAspectRatio, mediaFrameSize, trailerLevelCap } from "../utils/videoFraming";

function createVirtualPlaylistLoader(playlists: Map<string, string>) {
  const BaseLoader = Hls.DefaultConfig.loader;
  return class VirtualPlaylistLoader implements Loader<PlaylistLoaderContext> {
    private inner: Loader<PlaylistLoaderContext>;
    private aborted = false;
    context: PlaylistLoaderContext | null = null;
    stats: LoaderStats;

    constructor(config: HlsConfig) {
      this.inner = new BaseLoader(config) as Loader<PlaylistLoaderContext>;
      this.stats = this.inner.stats;
    }

    destroy(): void {
      this.aborted = true;
      this.inner.destroy();
    }

    abort(): void {
      this.aborted = true;
      this.inner.abort();
    }

    getCacheAge(): number | null {
      return this.inner.getCacheAge?.() ?? null;
    }

    getResponseHeader(name: string): string | null {
      return this.inner.getResponseHeader?.(name) ?? null;
    }

    load(
      context: PlaylistLoaderContext,
      config: LoaderConfiguration,
      callbacks: LoaderCallbacks<PlaylistLoaderContext>
    ): void {
      this.aborted = false;
      this.context = context;
      const virtual = playlists.get(context.url);
      if (virtual === undefined) {
        this.inner.load(context, config, callbacks);
        return;
      }

      const now = performance.now();
      const size = virtual.length;
      this.stats = {
        aborted: false,
        loaded: size,
        retry: 0,
        total: size,
        chunkCount: 1,
        bwEstimate: 0,
        loading: { start: now, first: now, end: now },
        parsing: { start: 0, end: 0 },
        buffering: { start: 0, first: 0, end: 0 },
      };

      void Promise.resolve().then(() => {
        if (this.aborted) {
          this.stats.aborted = true;
          callbacks.onAbort?.(this.stats, context, null);
          return;
        }
        callbacks.onSuccess(
          { url: context.url, data: virtual, code: 200 },
          this.stats,
          context,
          null
        );
      });
    }
  };
}

interface TrailerPlayerProps {
  trailer: TrailerInfo | null;
  trailerLabel: string | null;
  posterCandidates: string[];
  screenshots: string[];
  slideStart: number;
  reduceMotion: boolean;
  fallbackTitle?: string;
  collapseWhenEmpty?: boolean;
  onDemandActive?: boolean;
  muted: boolean;
  menuOpen?: boolean;
  volume: number;
  maxResolution: TrailerResolution;
  inspectorWidth: number;
  inspectorHeight: number;
  onReadyStateChange?: (state: "loading" | "ready" | "fallback") => void;
  onTrailerFailed?: (failed: boolean) => void;
}

const AUTO_LOADING_DELAY_MS = 900;
const UNAVAILABLE_NOTICE_MS = 3200;

export const TrailerPlayer: React.FC<TrailerPlayerProps> = ({
  trailer,
  trailerLabel,
  posterCandidates,
  screenshots: slidesList,
  slideStart,
  reduceMotion,
  fallbackTitle,
  collapseWhenEmpty = false,
  onDemandActive = false,
  muted,
  menuOpen = false,
  volume,
  maxResolution,
  inspectorWidth,
  inspectorHeight,
  onReadyStateChange,
  onTrailerFailed,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [trailerFailed, setTrailerFailed] = useState(false);
  const [showLoadingNotice, setShowLoadingNotice] = useState(false);
  const [showUnavailableNotice, setShowUnavailableNotice] = useState(false);
  const [videoAspectRatio, setVideoAspectRatio] = useState<number | null>(null);
  const [posterIndex, setPosterIndex] = useState(0);
  const [slideOffset, setSlideOffset] = useState(0);
  const [failedSlides, setFailedSlides] = useState<number[]>([]);
  const [badgeFaded, setBadgeFaded] = useState(false);
  const [badgeRevealNonce, setBadgeRevealNonce] = useState(0);

  const activeTrailer = trailer;
  const candidatesKey = posterCandidates.join("|");
  const slidesKey = slidesList.join("|");

  useEffect(() => {
    setPosterIndex(0);
  }, [candidatesKey]);

  useEffect(() => {
    setSlideOffset(0);
    setFailedSlides([]);
  }, [slidesKey, reduceMotion, trailer]);

  const effectivePoster =
    posterIndex < posterCandidates.length ? posterCandidates[posterIndex] : null;
  const fallbackDirectUrl = activeTrailer?.mp4Url || activeTrailer?.webmUrl || null;
  const resolvedDashAv1Url = resolveDashAv1Url(activeTrailer);
  const hasPlayableTrailer = Boolean(
    activeTrailer && (activeTrailer.hlsUrl || resolvedDashAv1Url || fallbackDirectUrl)
  );
  const validSlides = slidesList.reduce<Array<{ url: string; index: number }>>((acc, url, index) => {
    if (!failedSlides.includes(index)) acc.push({ url, index });
    return acc;
  }, []);
  // Keep the poster steady while a trailer is buffering; only fall back to screenshots once
  // there is no playable trailer or every video source has failed.
  const showSlideshow = validSlides.length > 0 && (!hasPlayableTrailer || trailerFailed);
  const currentSlidePos = validSlides.length > 0 ? (slideStart + slideOffset) % validSlides.length : 0;
  const currentSlide = showSlideshow ? validSlides[currentSlidePos] : null;
  const activePosterUrl = currentSlide ? currentSlide.url : effectivePoster;

  // Immediate feedback when the user requests on-demand playback; delayed subtle label for auto mode.
  useEffect(() => {
    if (!hasPlayableTrailer || isVideoReady || trailerFailed) {
      setShowLoadingNotice(false);
      return;
    }
    if (onDemandActive) {
      setShowLoadingNotice(true);
      return;
    }
    setShowLoadingNotice(false);
    const id = window.setTimeout(() => setShowLoadingNotice(true), AUTO_LOADING_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [hasPlayableTrailer, isVideoReady, trailerFailed, onDemandActive]);

  // Brief failure notice when all trailer sources fail.
  useEffect(() => {
    if (!trailerFailed) {
      setShowUnavailableNotice(false);
      return;
    }
    setShowUnavailableNotice(true);
    const id = window.setTimeout(() => setShowUnavailableNotice(false), UNAVAILABLE_NOTICE_MS);
    return () => window.clearTimeout(id);
  }, [trailerFailed]);

  // Auto-fade the video audio/trailer badge after 2.4s so the trailer breathes cleanly;
  // resurface briefly whenever mute state, trailer, or media mode changes.
  useEffect(() => {
    if (!hasPlayableTrailer || !isVideoReady || trailerFailed) {
      setBadgeFaded(false);
      return;
    }
    setBadgeFaded(false);
    const id = window.setTimeout(() => {
      setBadgeFaded(true);
    }, 2400);
    return () => window.clearTimeout(id);
  }, [
    hasPlayableTrailer,
    isVideoReady,
    trailerFailed,
    muted,
    badgeRevealNonce,
    activeTrailer?.hlsUrl,
    resolvedDashAv1Url,
    fallbackDirectUrl,
  ]);

  useEffect(() => {
    if (reduceMotion || !showSlideshow || validSlides.length <= 1) return;
    const id = window.setInterval(() => {
      setSlideOffset((prev) => (prev + 1) % validSlides.length);
    }, 3000);
    return () => window.clearInterval(id);
  }, [reduceMotion, showSlideshow, validSlides.length, slidesKey, slideStart]);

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
    setTrailerFailed(false);
    setVideoAspectRatio(null);
    onTrailerFailed?.(false);

    if (!video || !hasPlayableTrailer || !activeTrailer) {
      onReadyStateChange?.("fallback");
      return;
    }

    onReadyStateChange?.("loading");
    let cancelled = false;
    let playerResize: ResizeObserver | undefined;
    let canPlayFallbackTimer: number | null = null;
    let manifestAbort: AbortController | null = null;
    let notifiedReady = false;
    let activeDirectIndex: number | null = null;

    const mediaSource = typeof Hls.getMediaSource === "function" ? Hls.getMediaSource() : undefined;
    const isTypeSupported =
      mediaSource && typeof mediaSource.isTypeSupported === "function"
        ? (mime: string) => mediaSource.isTypeSupported(mime)
        : undefined;
    const sources = selectTrailerSources(activeTrailer, mediaSource);

    const syncVideoAspectRatio = () => {
      if (cancelled) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw >= 32 && vh >= 32) {
        setVideoAspectRatio(computeMediaAspectRatio(vw, vh));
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

    const stopCurrentSource = () => {
      activeDirectIndex = null;
      playerResize?.disconnect();
      playerResize = undefined;
      if (manifestAbort) {
        manifestAbort.abort();
        manifestAbort = null;
      }
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {
          // Ignore teardown errors
        }
        hlsRef.current = null;
      }
    };

    const cleanupPlayer = () => {
      if (canPlayFallbackTimer !== null) {
        window.clearTimeout(canPlayFallbackTimer);
        canPlayFallbackTimer = null;
      }
      stopCurrentSource();
      try {
        video.pause();
        video.removeAttribute("src");
        video.load();
      } catch {
        // Ignore teardown errors
      }
    };

    const failToFallback = () => {
      if (cancelled) return;
      stopCurrentSource();
      setIsVideoReady(false);
      setTrailerFailed(true);
      setVideoAspectRatio(null);
      onTrailerFailed?.(true);
      onReadyStateChange?.("fallback");
    };

    const startDirectUrl = (url: string, index: number) => {
      if (cancelled) return;
      stopCurrentSource();
      activeDirectIndex = index;
      video.src = url;
      video.play().catch(() => {
        // Autoplay may be blocked if unmuted before user interaction
      });
    };

    const startHlsStream = (
      masterUrl: string,
      index: number,
      virtualPlaylists?: Map<string, string>
    ) => {
      if (cancelled) return;
      stopCurrentSource();
      const hls = new Hls({
        enableWorker: typeof Worker !== "undefined",
        autoStartLoad: false,
        startLevel: 0,
        maxBufferLength: 6,
        maxMaxBufferLength: 10,
        maxBufferSize: 3 * 1024 * 1024,
        ...(virtualPlaylists ? { pLoader: createVirtualPlaylistLoader(virtualPlaylists) } : {}),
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
        if (cancelled || hlsRef.current !== hls) return;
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
        if (cancelled || hlsRef.current !== hls || !data.fatal) return;
        trySource(index + 1);
      });

      hls.attachMedia(video);
      hls.loadSource(masterUrl);
    };

    const startDashStream = (mpdUrl: string, index: number) => {
      if (cancelled) return;
      stopCurrentSource();
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      manifestAbort = controller;

      void fetch(mpdUrl, controller ? { signal: controller.signal } : undefined)
        .then((response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.text().then((xml) => ({ xml, finalUrl: response.url || mpdUrl }));
        })
        .then(({ xml, finalUrl }) => {
          if (cancelled || manifestAbort !== controller) return;
          manifestAbort = null;
          const bundle = dashMpdToHlsPlaylists(xml, finalUrl, isTypeSupported);
          if (!bundle) {
            trySource(index + 1);
            return;
          }
          startHlsStream(bundle.masterUrl, index, bundle.playlists);
        })
        .catch(() => {
          if (cancelled || manifestAbort !== controller) return;
          manifestAbort = null;
          trySource(index + 1);
        });
    };

    const trySource = (index: number) => {
      if (cancelled) return;
      if (index >= sources.length) {
        failToFallback();
        return;
      }

      const source = sources[index];
      if (source.kind === "hls") {
        if (Hls.isSupported()) {
          startHlsStream(source.url, index);
        } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
          startDirectUrl(source.url, index);
        } else {
          trySource(index + 1);
        }
      } else if (source.kind === "dash") {
        if (Hls.isSupported()) {
          startDashStream(source.url, index);
        } else {
          trySource(index + 1);
        }
      } else {
        startDirectUrl(source.url, index);
      }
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
      if (activeDirectIndex !== null) {
        const nextIndex = activeDirectIndex + 1;
        activeDirectIndex = null;
        if (nextIndex < sources.length) {
          trySource(nextIndex);
          return;
        }
      }
      if (hlsRef.current || manifestAbort) return;
      failToFallback();
    };

    video.addEventListener("loadedmetadata", syncVideoAspectRatio);
    video.addEventListener("resize", syncVideoAspectRatio);
    video.addEventListener("playing", handlePlaying);
    video.addEventListener("canplay", handleCanPlay);
    video.addEventListener("error", handleVideoError);
    video.muted = muted;
    video.volume = Math.max(0, Math.min(1, volume));

    trySource(0);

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
    resolvedDashAv1Url,
    activeTrailer?.mp4Url,
    activeTrailer?.webmUrl,
    maxResolution,
  ]);

  if (collapseWhenEmpty && !activePosterUrl && !hasPlayableTrailer && !showSlideshow) {
    return null;
  }

  const frameStyle = mediaFrameSize(
    inspectorWidth,
    inspectorHeight,
    hasPlayableTrailer && !trailerFailed ? videoAspectRatio : null
  );
  const hasSideGutters = frameStyle.width < inspectorWidth - 1;

  const mediaNode = (
    <div className="dlp-media" style={frameStyle}>
      {activePosterUrl ? (
        <img
          className="dlp-poster"
          src={activePosterUrl}
          alt=""
          draggable={false}
          onError={() => {
            if (currentSlide) {
              setFailedSlides((prev) =>
                prev.includes(currentSlide.index) ? prev : [...prev, currentSlide.index]
              );
            } else {
              setPosterIndex((prev) => prev + 1);
            }
          }}
        />
      ) : (
        <div className="dlp-poster-fallback">
          <span>{fallbackTitle || ""}</span>
        </div>
      )}
      {hasPlayableTrailer && !trailerFailed && (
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
      {hasPlayableTrailer && isVideoReady && !trailerFailed ? (
        <button
          type="button"
          tabIndex={-1}
          disabled={menuOpen}
          data-dlp-action={menuOpen ? undefined : "audio"}
          aria-label={muted ? "Unmute" : "Mute"}
          onMouseDown={event => event.preventDefault()}
          onTouchStart={event => {
            if (badgeFaded) {
              event.preventDefault();
              event.stopPropagation();
              setBadgeRevealNonce((n) => n + 1);
            }
          }}
          className={`dlp-action dlp-trailer-badge${
            badgeFaded ? " dlp-trailer-badge-faded" : ""
          }`}
        >
          {muted ? <FaVolumeMute /> : <FaVolumeUp />}
          {trailerLabel && <span>{trailerLabel}</span>}
        </button>
      ) : showLoadingNotice ? (
        <div className="dlp-trailer-badge dlp-trailer-status" role="status">
          <span>{onDemandActive ? "Loading trailer…" : "Loading…"}</span>
        </div>
      ) : showSlideshow ? (
        <div className="dlp-trailer-badge">
          <FaImages />
          <span>
            {currentSlidePos + 1}/{validSlides.length}
          </span>
        </div>
      ) : null}
      {showUnavailableNotice && (
        <div className="dlp-trailer-notice" role="status">
          Trailer unavailable
        </div>
      )}
    </div>
  );

  if (hasSideGutters) {
    return <div className="dlp-media-stage">{mediaNode}</div>;
  }
  return mediaNode;
};
