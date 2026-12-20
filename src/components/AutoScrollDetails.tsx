import React, { useLayoutEffect, useRef, useState } from "react";

interface AutoScrollDetailsProps {
  children: React.ReactNode;
  menuOpen: boolean;
  active: boolean;
  speed: number;
}

const TOP_PAUSE_MS = 4000;
const BOTTOM_PAUSE_MS = 2600;
const FADE_OUT_MS = 260;
const FADE_IN_MS = 260;
const MIN_OVERFLOW_PX = 4;

type ScrollMaskState = "none" | "top" | "mid" | "bottom";

// The player stays fixed while the entire body moves. Remount for each new game.
export const AutoScrollDetails: React.FC<AutoScrollDetailsProps> = ({
  children,
  menuOpen,
  active,
  speed,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const manual = useRef(false);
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
  }, []);

  useLayoutEffect(() => {
    const viewportEl = viewportRef.current;
    const contentEl = contentRef.current;
    if (!viewportEl || !contentEl) return;

    contentEl.style.transform = "translate3d(0, 0, 0)";
    contentEl.style.opacity = "1";

    if (!active || manual.current || overflowPx <= MIN_OVERFLOW_PX || typeof contentEl.animate !== "function") {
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
        2000 / speed, TOP_PAUSE_MS, scrollToBottom);
    }

    function scrollToBottom() {
      setMaskState("mid");
      play([{ transform: nearTop }, { transform: bottom }],
        (overflowPx - 2) * 1000 / speed, 0, fadeAtBottom);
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

    const cancel = () => {
      if (!animation) return;
      animation.onfinish = null;
      animation.cancel();
      animation = undefined;
    };

    // Hand the current reading position to native scrolling until the game changes.
    const takeOver = () => {
      if (!animation) return;
      manual.current = true;
      const offset = viewportEl.getBoundingClientRect().top - contentEl.getBoundingClientRect().top;
      cancel();
      viewportEl.scrollTop = offset;
      setMaskState("none");
    };

    startCycle();
    viewportEl.addEventListener("wheel", takeOver, { passive: true });
    viewportEl.addEventListener("touchstart", takeOver, { passive: true });
    return () => {
      cancel();
      viewportEl.removeEventListener("wheel", takeOver);
      viewportEl.removeEventListener("touchstart", takeOver);
    };
  }, [active, speed, overflowPx]);

  const viewportClass =
    maskState === "none"
      ? "dlp-details-viewport"
      : `dlp-details-viewport dlp-details-mask-${maskState}`;

  return (
    <div
      ref={viewportRef}
      className={viewportClass}
      style={{ pointerEvents: overflowPx && !menuOpen ? "auto" : "none" }}
      onMouseDown={event => event.preventDefault()}
    >
      <div ref={contentRef} className="dlp-body">{children}</div>
    </div>
  );
};
