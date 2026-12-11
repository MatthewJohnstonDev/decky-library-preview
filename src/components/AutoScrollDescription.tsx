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

    if (!active || overflowPx <= MIN_OVERFLOW_PX || typeof contentEl.animate !== "function") {
      setMaskState("none");
      return;
    }

    const top = "translate3d(0, 0, 0)";
    const nearTop = "translate3d(0, -2px, 0)";
    const bottom = `translate3d(0, -${overflowPx}px, 0)`;
    let animation: Animation | undefined;

    const play = (frames: Keyframe[], duration: number, delay: number, done: () => void) => {
      animation?.cancel();
      animation = contentEl.animate(frames, { duration, delay, fill: "both" });
      animation.onfinish = done;
    };

    function startCycle() {
      setMaskState("top");
      play([{ transform: top }, { transform: nearTop }],
        2000 / SCROLL_SPEED_PX_PER_SEC, TOP_PAUSE_MS, scrollToBottom);
    }

    function scrollToBottom() {
      setMaskState("mid");
      play([{ transform: nearTop }, { transform: bottom }],
        (overflowPx - 2) * 1000 / SCROLL_SPEED_PX_PER_SEC, 0, fadeAtBottom);
    }

    function fadeAtBottom() {
      setMaskState("bottom");
      play([{ transform: bottom, opacity: 1 }, { transform: bottom, opacity: 0 }],
        FADE_OUT_MS, BOTTOM_PAUSE_MS, fadeAtTop);
    }

    function fadeAtTop() {
      setMaskState("top");
      play([{ transform: top, opacity: 0 }, { transform: top, opacity: 1 }],
        FADE_IN_MS, 0, startCycle);
    }

    startCycle();
    return () => {
      if (animation) {
        animation.onfinish = null;
        animation.cancel();
      }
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
