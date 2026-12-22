import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DETAILS_SCROLL_EVENT, detailsLayout } from "../utils/detailsLayout";

interface AutoScrollDetailsProps {
  /** Title, badges and ratings. */
  header: React.ReactNode;
  /** The description. */
  children: React.ReactNode;
  footer: React.ReactNode;
  hints: React.ReactNode;
  menuOpen: boolean;
  active: boolean;
  reduceMotion?: boolean;
  speed: number;
  minDescription: number;
}

const TOP_PAUSE_MS = 4000;
const BOTTOM_PAUSE_MS = 2600;
const FADE_OUT_MS = 260;
const FADE_IN_MS = 260;

type ScrollMaskState = "none" | "top" | "mid" | "bottom";

// Only the description moves while there is room for the rest. On short panels everything below the
// player moves together. In-card hints stay pinned outside the scroll container so Close stays reachable.
// Remount for each new game.
export const AutoScrollDetails: React.FC<AutoScrollDetailsProps> = ({
  header,
  children,
  footer,
  hints,
  menuOpen,
  active,
  reduceMotion = false,
  speed,
  minDescription,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const descriptionRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLDivElement | null>(null);
  const manual = useRef(false);
  const resumeOffsetRef = useRef(0);
  const takeOverRef = useRef<(() => void) | null>(null);
  const [{ pinned, overflow }, setLayout] = useState({ pinned: true, overflow: 0 });
  const [maskState, setMaskState] = useState<ScrollMaskState>("none");
  const [manualActive, setManualActive] = useState(false);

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

  // Allow keyboard PageUp/PageDown and controller right-stick scrolling to scroll overflowing text.
  useEffect(() => {
    const panel = panelRef.current;
    const win = panel?.ownerDocument?.defaultView;
    if (!win) return;
    const onScrollRequest = (evt: Event) => {
      if (menuOpen || !overflow) return;
      const detail = (evt as CustomEvent<{ delta?: number; page?: number } | undefined>).detail;
      const viewportEl = pinned ? descriptionRef.current : panelRef.current;
      if (!viewportEl) return;
      takeOverRef.current?.();
      manual.current = true;
      setManualActive(true);
      const step = typeof detail?.delta === "number"
        ? detail.delta
        : (detail?.page ?? 1) * Math.max(60, Math.round(viewportEl.clientHeight * 0.8));
      const nextTop = Math.max(0, Math.min(viewportEl.scrollHeight - viewportEl.clientHeight, viewportEl.scrollTop + step));
      if (typeof viewportEl.scrollTo === "function") {
        viewportEl.scrollTo({ top: nextTop, behavior: reduceMotion ? "auto" : "smooth" });
      } else {
        viewportEl.scrollTop = nextTop;
      }
    };
    win.addEventListener(DETAILS_SCROLL_EVENT, onScrollRequest);
    return () => win.removeEventListener(DETAILS_SCROLL_EVENT, onScrollRequest);
  }, [menuOpen, overflow, pinned, reduceMotion]);

  useLayoutEffect(() => {
    const viewportEl = pinned ? descriptionRef.current : panelRef.current;
    const contentEl = pinned ? textRef.current : bodyRef.current;
    const resting = pinned ? panelRef.current : descriptionRef.current;
    if (!viewportEl || !contentEl) return;
    if (resting) resting.scrollTop = 0;

    if (!overflow) {
      resumeOffsetRef.current = 0;
      takeOverRef.current = null;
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
      takeOverRef.current = null;
      syncMask();
      return () => viewportEl.removeEventListener("scroll", syncMask);
    }

    const top = "translate3d(0, 0, 0)";
    const nearTop = "translate3d(0, -2px, 0)";
    const bottom = `translate3d(0, -${overflow}px, 0)`;

    const play = (frames: Keyframe[], duration: number, delay: number, done: () => void) => {
      animation?.cancel();
      animation = contentEl.animate(frames, { duration: Math.max(1, duration), delay, fill: "both" });
      animation.onfinish = done;
    };

    function startCycle() {
      setMaskState("top");
      play([{ transform: top }, { transform: nearTop }],
        2000 / speed, TOP_PAUSE_MS, scrollToBottom);
    }

    function scrollToBottom(fromOffset = 2) {
      const clamped = Math.max(0, Math.min(overflow, fromOffset));
      const remaining = Math.max(1, overflow - clamped);
      setMaskState(clamped <= 2 ? "mid" : "mid");
      play([{ transform: `translate3d(0, -${clamped}px, 0)` }, { transform: bottom }],
        remaining * 1000 / speed, 0, fadeAtBottom);
    }

    function fadeAtBottom() {
      setMaskState("bottom");
      play([{ transform: bottom, opacity: 1 }, { transform: bottom, opacity: 0 }],
        FADE_OUT_MS, BOTTOM_PAUSE_MS, fadeAtTop);
    }

    function fadeAtTop() {
      resumeOffsetRef.current = 0;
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

    const currentOffset = () =>
      Math.max(0, viewportEl.getBoundingClientRect().top - contentEl.getBoundingClientRect().top);

    // Hand the current reading position to native scrolling until the game changes.
    const takeOver = () => {
      if (!animation) return;
      manual.current = true;
      setManualActive(true);
      const offset = currentOffset();
      resumeOffsetRef.current = offset;
      cancel();
      viewportEl.scrollTop = offset;
      syncMask();
    };
    takeOverRef.current = takeOver;

    // Preserve the reader's place if late playtime updates adjust overflow while scrolling.
    const savedOffset = Math.min(resumeOffsetRef.current, overflow);
    if (savedOffset > 2) {
      scrollToBottom(savedOffset);
    } else {
      startCycle();
    }
    viewportEl.addEventListener("wheel", takeOver, { passive: true });
    viewportEl.addEventListener("touchstart", takeOver, { passive: true });
    return () => {
      if (animation) {
        resumeOffsetRef.current = currentOffset();
      }
      takeOverRef.current = null;
      cancel();
      viewportEl.removeEventListener("scroll", syncMask);
      viewportEl.removeEventListener("wheel", takeOver);
      viewportEl.removeEventListener("touchstart", takeOver);
    };
  }, [active, speed, overflow, pinned]);

  const mask = maskState === "none" ? "" : ` dlp-details-mask-${maskState}`;
  const showManualScrollbar = overflow > 0 && (!active || manualActive);
  const manualClass = showManualScrollbar ? " dlp-scrollable-manual" : "";
  const pointerEvents = overflow && !menuOpen ? "auto" : "none";

  return (
    <>
      <div
        ref={panelRef}
        className={`dlp-details${pinned ? " dlp-details-pinned" : `${mask}${manualClass}`}`}
        style={{ pointerEvents: pinned ? "none" : pointerEvents }}
        onMouseDown={event => event.preventDefault()}
      >
        <div ref={bodyRef} className="dlp-body">
          <div className={`dlp-header${children ? " dlp-header-ruled" : ""}`}>{header}</div>
          <div
            ref={descriptionRef}
            className={`dlp-description-viewport${pinned ? `${mask}${manualClass}` : ""}`}
            style={{ pointerEvents: pinned ? pointerEvents : undefined }}
          >
            <div ref={textRef}>{children}</div>
          </div>
          <div className="dlp-footer">{footer}</div>
        </div>
      </div>
      {hints && <div className="dlp-hints">{hints}</div>}
    </>
  );
};
