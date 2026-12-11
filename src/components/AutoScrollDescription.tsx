import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

interface AutoScrollDescriptionProps {
  text: string;
  resetKey: string | number;
  active: boolean;
}

const TOP_PAUSE_MS = 2200;
const BOTTOM_PAUSE_MS = 2600;
const FADE_OUT_MS = 260;
const FADE_IN_MS = 260;
const SCROLL_SPEED_PX_PER_SEC = 18;
const MIN_OVERFLOW_PX = 4;

type ScrollMaskState = "none" | "top" | "mid" | "bottom";

/**
 * Displays the game description using all remaining vertical space in the split inspector.
 * When the text exceeds the available height, smoothly auto-scrolls down at a gentle reading
 * pace, pauses at the bottom, and gently fades back to the top in a loop.
 */
export const AutoScrollDescription: React.FC<AutoScrollDescriptionProps> = ({
  text,
  resetKey,
  active,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLParagraphElement | null>(null);
  const [overflowPx, setOverflowPx] = useState(0);
  const [maskState, setMaskState] = useState<ScrollMaskState>("none");

  useLayoutEffect(() => {
    const viewportEl = viewportRef.current;
    const contentEl = contentRef.current;
    if (!viewportEl || !contentEl) {
      setOverflowPx(0);
      return;
    }

    const measure = () => {
      const avail = viewportEl.clientHeight;
      const total = contentEl.scrollHeight;
      const diff = avail > 0 ? Math.max(0, Math.ceil(total - avail)) : 0;
      const next = diff > MIN_OVERFLOW_PX ? diff : 0;
      setOverflowPx((prev) => (Math.abs(prev - next) <= 1 ? prev : next));
    };

    measure();

    const ResizeObs =
      viewportEl.ownerDocument?.defaultView?.ResizeObserver ??
      (typeof ResizeObserver !== "undefined" ? ResizeObserver : null);
    if (!ResizeObs) return;

    const ro = new ResizeObs(() => measure());
    ro.observe(viewportEl);
    ro.observe(contentEl);
    return () => ro.disconnect();
  }, [text, resetKey]);

  useEffect(() => {
    const contentEl = contentRef.current;
    if (!contentEl) return;

    contentEl.style.transform = "translate3d(0, 0, 0)";
    contentEl.style.opacity = "1";

    if (!active || overflowPx <= MIN_OVERFLOW_PX) {
      setMaskState("none");
      return;
    }

    setMaskState("top");

    const win = contentEl.ownerDocument?.defaultView ?? window;
    const reqAnim = win.requestAnimationFrame.bind(win);
    const cancelAnim = win.cancelAnimationFrame.bind(win);

    type Phase = "pause_top" | "scrolling" | "pause_bottom" | "fade_out" | "fade_in";
    let phase: Phase = "pause_top";
    let phaseElapsedMs = 0;
    let offsetPx = 0;
    let lastMask: ScrollMaskState = "top";
    let lastTimestamp: number | null = null;
    let rafId = 0;

    const updateMask = (next: ScrollMaskState) => {
      if (next !== lastMask) {
        lastMask = next;
        setMaskState(next);
      }
    };

    const tick = (now: number) => {
      if (lastTimestamp === null) {
        lastTimestamp = now;
      }
      // Clamp frame delta so tab/sleep pauses never cause a huge jump
      const dtMs = Math.min(100, Math.max(0, now - lastTimestamp));
      lastTimestamp = now;
      phaseElapsedMs += dtMs;

      if (phase === "pause_top") {
        if (phaseElapsedMs >= TOP_PAUSE_MS) {
          phase = "scrolling";
          phaseElapsedMs = 0;
        }
      } else if (phase === "scrolling") {
        offsetPx = Math.min(
          overflowPx,
          offsetPx + (dtMs / 1000) * SCROLL_SPEED_PX_PER_SEC
        );
        contentEl.style.transform = `translate3d(0, -${offsetPx.toFixed(2)}px, 0)`;

        if (offsetPx >= overflowPx - 1) {
          offsetPx = overflowPx;
          contentEl.style.transform = `translate3d(0, -${offsetPx.toFixed(2)}px, 0)`;
          updateMask("bottom");
          phase = "pause_bottom";
          phaseElapsedMs = 0;
        } else if (offsetPx > 2) {
          updateMask("mid");
        }
      } else if (phase === "pause_bottom") {
        if (phaseElapsedMs >= BOTTOM_PAUSE_MS) {
          phase = "fade_out";
          phaseElapsedMs = 0;
        }
      } else if (phase === "fade_out") {
        const progress = Math.min(1, phaseElapsedMs / FADE_OUT_MS);
        contentEl.style.opacity = (1 - progress).toFixed(3);
        if (progress >= 1) {
          offsetPx = 0;
          contentEl.style.transform = "translate3d(0, 0, 0)";
          updateMask("top");
          phase = "fade_in";
          phaseElapsedMs = 0;
        }
      } else if (phase === "fade_in") {
        const progress = Math.min(1, phaseElapsedMs / FADE_IN_MS);
        contentEl.style.opacity = progress.toFixed(3);
        if (progress >= 1) {
          contentEl.style.opacity = "1";
          phase = "pause_top";
          phaseElapsedMs = 0;
        }
      }

      rafId = reqAnim(tick);
    };

    rafId = reqAnim(tick);

    return () => {
      cancelAnim(rafId);
      contentEl.style.transform = "translate3d(0, 0, 0)";
      contentEl.style.opacity = "1";
    };
  }, [active, overflowPx, text, resetKey]);

  const viewportClass =
    maskState === "none"
      ? "dlp-desc-scroll-viewport"
      : `dlp-desc-scroll-viewport dlp-desc-mask-${maskState}`;

  return (
    <div ref={viewportRef} className={viewportClass}>
      <p ref={contentRef} className="dlp-description dlp-description-split">
        {text}
      </p>
    </div>
  );
};
