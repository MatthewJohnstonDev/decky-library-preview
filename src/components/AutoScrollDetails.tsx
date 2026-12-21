import React, { useLayoutEffect, useRef, useState } from "react";
import { detailsLayout } from "../utils/detailsLayout";

interface AutoScrollDetailsProps {
  /** Title, badges and ratings. */
  header: React.ReactNode;
  /** The description. */
  children: React.ReactNode;
  footer: React.ReactNode;
  hints: React.ReactNode;
  menuOpen: boolean;
  active: boolean;
  speed: number;
  minDescription: number;
}

const TOP_PAUSE_MS = 4000;
const BOTTOM_PAUSE_MS = 2600;
const FADE_OUT_MS = 260;
const FADE_IN_MS = 260;

type ScrollMaskState = "none" | "top" | "mid" | "bottom";

// Only the description moves while there is room for the rest. On short panels everything below the
// player moves together. Remount for each new game.
export const AutoScrollDetails: React.FC<AutoScrollDetailsProps> = ({
  header,
  children,
  footer,
  hints,
  menuOpen,
  active,
  speed,
  minDescription,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const descriptionRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLDivElement | null>(null);
  const manual = useRef(false);
  const [{ pinned, overflow }, setLayout] = useState({ pinned: true, overflow: 0 });
  const [maskState, setMaskState] = useState<ScrollMaskState>("none");

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const body = bodyRef.current;
    const text = textRef.current;
    if (!panel || !body || !text) return;
    const fixedParts = Array.from(body.children).filter(part => part !== descriptionRef.current);

    // These heights don't depend on which part scrolls, so the layout can't flip back and forth.
    const measure = () => {
      const next = detailsLayout({
        available: panel.clientHeight,
        fixed: fixedParts.reduce((sum, part) => sum + part.getBoundingClientRect().height, 0),
        description: text.getBoundingClientRect().height,
        minDescription,
      });
      setLayout(prev => prev.pinned === next.pinned && Math.abs(prev.overflow - next.overflow) <= 1
        ? prev : next);
    };

    measure();

    const ResizeObs =
      panel.ownerDocument?.defaultView?.ResizeObserver ??
      (typeof ResizeObserver !== "undefined" ? ResizeObserver : null);
    if (!ResizeObs) return;

    const ro = new ResizeObs(() => measure());
    for (const part of [panel, text, ...fixedParts]) ro.observe(part);
    return () => ro.disconnect();
  }, [minDescription]);

  useLayoutEffect(() => {
    const viewportEl = pinned ? descriptionRef.current : panelRef.current;
    const contentEl = pinned ? textRef.current : bodyRef.current;
    const resting = pinned ? panelRef.current : descriptionRef.current;
    if (!viewportEl || !contentEl) return;
    if (resting) resting.scrollTop = 0;

    if (!overflow) {
      setMaskState("none");
      return;
    }

    let animation: Animation | undefined;

    // Without the animation, fade whichever edge has more text behind it.
    const syncMask = () => {
      if (animation) return;
      const end = viewportEl.scrollHeight - viewportEl.clientHeight;
      setMaskState(viewportEl.scrollTop <= 1 ? "top" : viewportEl.scrollTop >= end - 1 ? "bottom" : "mid");
    };
    viewportEl.addEventListener("scroll", syncMask, { passive: true });

    if (!active || manual.current || typeof contentEl.animate !== "function") {
      syncMask();
      return () => viewportEl.removeEventListener("scroll", syncMask);
    }

    const top = "translate3d(0, 0, 0)";
    const nearTop = "translate3d(0, -2px, 0)";
    const bottom = `translate3d(0, -${overflow}px, 0)`;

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
        (overflow - 2) * 1000 / speed, 0, fadeAtBottom);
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
      syncMask();
    };

    startCycle();
    viewportEl.addEventListener("wheel", takeOver, { passive: true });
    viewportEl.addEventListener("touchstart", takeOver, { passive: true });
    return () => {
      cancel();
      viewportEl.removeEventListener("scroll", syncMask);
      viewportEl.removeEventListener("wheel", takeOver);
      viewportEl.removeEventListener("touchstart", takeOver);
    };
  }, [active, speed, overflow, pinned]);

  const mask = maskState === "none" ? "" : ` dlp-details-mask-${maskState}`;
  const pointerEvents = overflow && !menuOpen ? "auto" : "none";

  return (
    <div
      ref={panelRef}
      className={`dlp-details${pinned ? " dlp-details-pinned" : mask}`}
      style={{ pointerEvents: pinned ? "none" : pointerEvents }}
      onMouseDown={event => event.preventDefault()}
    >
      <div ref={bodyRef} className="dlp-body">
        <div className={`dlp-header${children ? " dlp-header-ruled" : ""}`}>{header}</div>
        <div
          ref={descriptionRef}
          className={`dlp-description-viewport${pinned ? mask : ""}`}
          style={{ pointerEvents: pinned ? pointerEvents : undefined }}
        >
          <div ref={textRef}>{children}</div>
        </div>
        <div className="dlp-footer">{footer}</div>
        <div className="dlp-hints">{hints}</div>
      </div>
    </div>
  );
};
