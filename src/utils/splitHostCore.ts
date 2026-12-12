export const SPLIT_ACTIVE_CLASS = "dlp-split-active";
export const SPLIT_WIDTH_CSS_VAR = "--dlp-split-width";
export const SPLIT_HOST_ATTR = "data-dlp-split-host";
export const SPLIT_HEADER_ATTR = "data-dlp-split-header";

export type SplitHostMode = "flow" | "abs";

export interface FooterHintsSlot {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SteamChromeClasses {
  headerAnchorClasses: readonly string[];
  footerClasses: readonly string[];
  quickAccessFooterClasses: readonly string[];
  footerSpacerClasses: readonly string[];
  footerLegendClasses: readonly string[];
}

export interface SteamChromeMetrics {
  headerEl: HTMLElement | null;
  footerEl: HTMLElement | null;
  headerHeight: number;
  footerHeight: number;
  footerHintsSlot: FooterHintsSlot | null;
}

const VALID_CLASS_TOKEN_RE = /^[A-Za-z_-][A-Za-z0-9_-]{1,120}$/;
const DEFAULT_CHROME_MARGIN = 48;
const MIN_FOOTER_SLOT_WIDTH = 180;

export function escapeCssClassToken(token: string): string {
  return token.replace(/([^A-Za-z0-9_-])/g, "\\$1");
}

export function sanitizeClassTokens(rawValues: readonly unknown[]): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawValues) {
    if (typeof raw !== "string") continue;
    for (const part of raw.trim().split(/\s+/)) {
      if (VALID_CLASS_TOKEN_RE.test(part) && !seen.has(part)) {
        seen.add(part);
        ordered.push(part);
      }
    }
  }
  return ordered;
}

/**
 * Build CSS rules that narrow ONLY the single runtime-verified split host element
 * whenever `html.dlp-split-active` is enabled, and give Steam's top Header bar a single
 * unified background across the full viewport width so it never shows two different
 * colours above the narrowed Library vs the right-hand Inspector.
 *
 * Critically:
 * - For normal-flow / `position: relative` containers (`flow`), we NEVER set `right`
 *   (setting `right: 460px` on a `position: relative` container shifts it 460px off-screen
 *   to the left, leaving the viewport black).
 * - For `position: absolute` / `fixed` containers (`abs`), we explicitly pin `left: 0`
 *   and `right: auto` alongside the narrowed width so it stays flush on the left side.
 */
export function buildSplitActiveCss(): string {
  return `
html.${SPLIT_ACTIVE_CLASS} [${SPLIT_HOST_ATTR}="flow"] {
  width: calc(100vw - var(${SPLIT_WIDTH_CSS_VAR}, 380px)) !important;
  max-width: calc(100vw - var(${SPLIT_WIDTH_CSS_VAR}, 380px)) !important;
  margin-left: 0 !important;
  margin-right: auto !important;
  box-sizing: border-box !important;
  overflow-x: hidden !important;
}

html.${SPLIT_ACTIVE_CLASS} [${SPLIT_HOST_ATTR}="abs"] {
  left: 0 !important;
  right: auto !important;
  width: calc(100vw - var(${SPLIT_WIDTH_CSS_VAR}, 380px)) !important;
  max-width: calc(100vw - var(${SPLIT_WIDTH_CSS_VAR}, 380px)) !important;
  margin-left: 0 !important;
  margin-right: auto !important;
  box-sizing: border-box !important;
  overflow-x: hidden !important;
}

html.${SPLIT_ACTIVE_CLASS} [${SPLIT_HEADER_ATTR}="1"] {
  background: #141922 !important;
  background-image: none !important;
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.08) !important;
}
`;
}

export function classifySplitHostMode(
  el: HTMLElement,
  spDoc: Document
): SplitHostMode {
  try {
    const style = spDoc.defaultView?.getComputedStyle?.(el);
    const pos = style?.position ?? "";
    if (pos === "absolute" || pos === "fixed") {
      const rect =
        typeof el.getBoundingClientRect === "function"
          ? el.getBoundingClientRect()
          : null;
      if (!rect || Math.abs(rect.left) <= 8) {
        return "abs";
      }
    }
  } catch {
    // Default to safe flow mode
  }
  return "flow";
}

function isPortalOrRoot(
  el: HTMLElement | null | undefined,
  spDoc: Document,
  portalRoot: HTMLElement | null
): boolean {
  if (!el || el === spDoc.body || el === spDoc.documentElement) {
    return true;
  }
  if (el.id === "root") {
    return true;
  }
  if (
    portalRoot &&
    (el === portalRoot ||
      (typeof el.contains === "function" && el.contains(portalRoot)))
  ) {
    return true;
  }
  return false;
}

function isSafeSplitHost(
  el: HTMLElement | null | undefined,
  spDoc: Document,
  viewportWidth: number,
  portalRoot: HTMLElement | null
): el is HTMLElement {
  if (isPortalOrRoot(el, spDoc, portalRoot) || !el) {
    return false;
  }
  if (typeof el.getBoundingClientRect !== "function") {
    return false;
  }
  const rect = el.getBoundingClientRect();
  const alreadyMarked = Boolean(el.getAttribute?.(SPLIT_HOST_ATTR));
  const minWidth = alreadyMarked
    ? Math.max(320, viewportWidth * 0.45)
    : Math.max(320, viewportWidth * 0.85);

  if (rect.width < minWidth || rect.height < 300) {
    return false;
  }
  if (rect.left < -8 || rect.left > 48) {
    return false;
  }
  return true;
}

/**
 * Resolve the single safe Steam page container to narrow when Split-Screen Inspector is active.
 *
 * 1. Prefer Steam's known Library containers (`GamepadLibrary`, `GamepadTabbedPage`,
 *    `CollectionContents`) found via `closest()` from the focused card.
 * 2. On Home or custom pages (e.g. Wishlist Browser), pick the INNERMOST full-width
 *    scrollable container so Steam's outer UI shell, header, and footer are never touched.
 */
export function resolveSplitHostElement(
  cardEl: HTMLElement | null | undefined,
  spDoc: Document,
  preferredClasses: readonly string[],
  viewportWidth: number,
  portalRootId: string
): HTMLElement | null {
  if (!cardEl || !spDoc.body) return null;
  const portalRoot = spDoc.getElementById?.(portalRootId) ?? null;

  // Pass 1: Preferred Steam Library container classes
  for (const cls of preferredClasses) {
    if (!VALID_CLASS_TOKEN_RE.test(cls)) continue;
    const selector = `.${escapeCssClassToken(cls)}`;
    try {
      const candidate =
        cardEl === spDoc.body
          ? (spDoc.querySelector?.(selector) as HTMLElement | null)
          : (cardEl.closest?.(selector) as HTMLElement | null);
      if (isSafeSplitHost(candidate, spDoc, viewportWidth, portalRoot)) {
        return candidate;
      }
    } catch {
      // Ignore selector errors
    }
  }

  // Do not guess a fallback container for synthetic test previews anchored on body
  if (cardEl === spDoc.body) {
    return null;
  }

  // Pass 2: Innermost full-width scrollable (or absolute) container above the focused card
  let firstAbsoluteCandidate: HTMLElement | null = null;
  let cur: HTMLElement | null = cardEl.parentElement;

  for (let depth = 0; depth < 14 && cur && cur !== spDoc.body; depth += 1) {
    if (isPortalOrRoot(cur, spDoc, portalRoot)) {
      break;
    }
    if (isSafeSplitHost(cur, spDoc, viewportWidth, portalRoot)) {
      const style = spDoc.defaultView?.getComputedStyle?.(cur);
      const isScrollable =
        style?.overflowY === "auto" || style?.overflowY === "scroll";
      if (isScrollable) {
        return cur;
      }
      if (!firstAbsoluteCandidate && style?.position === "absolute") {
        firstAbsoluteCandidate = cur;
      }
    }
    cur = cur.parentElement;
  }

  return firstAbsoluteCandidate;
}

function isTopHeaderBar(
  el: HTMLElement | null | undefined,
  spDoc: Document,
  viewportWidth: number,
  portalRoot: HTMLElement | null
): boolean {
  if (isPortalOrRoot(el, spDoc, portalRoot) || !el) return false;
  if (typeof el.getBoundingClientRect !== "function") return false;
  const rect = el.getBoundingClientRect();
  return (
    rect.top >= -4 &&
    rect.top <= 4 &&
    rect.left >= -4 &&
    rect.left <= 4 &&
    rect.width >= viewportWidth * 0.94 &&
    rect.height >= 28 &&
    rect.height <= 68
  );
}

/**
 * Locate Steam Gaming Mode's full-width top Header bar (containing Search, Wi-Fi, Time, Battery)
 * so we can unify its background during Split-Screen mode and flush-align the inspector below it.
 */
export function resolveSplitHeaderElement(
  spDoc: Document,
  headerAnchorClasses: readonly string[],
  viewportWidth: number,
  portalRootId: string
): HTMLElement | null {
  if (!spDoc.body) return null;
  const portalRoot = spDoc.getElementById?.(portalRootId) ?? null;

  for (const cls of headerAnchorClasses) {
    if (!VALID_CLASS_TOKEN_RE.test(cls)) continue;
    try {
      const anchor = spDoc.querySelector?.(
        `.${escapeCssClassToken(cls)}`
      ) as HTMLElement | null;
      let cur: HTMLElement | null = anchor;
      for (let depth = 0; depth < 7 && cur && cur !== spDoc.body; depth += 1) {
        if (isTopHeaderBar(cur, spDoc, viewportWidth, portalRoot)) {
          return cur;
        }
        cur = cur.parentElement;
      }
    } catch {
      // Ignore selector error
    }
  }

  try {
    const candidates = spDoc.querySelectorAll?.(
      "header, [class*='Header'], [class*='header']"
    );
    if (candidates) {
      for (let i = 0; i < candidates.length; i += 1) {
        const el = candidates[i] as HTMLElement;
        if (isTopHeaderBar(el, spDoc, viewportWidth, portalRoot)) {
          return el;
        }
      }
    }
  } catch {
    // Ignore selector error
  }

  return null;
}

function hasAnyClass(el: HTMLElement, classes: readonly string[]): boolean {
  if (classes.length === 0) return false;
  const className = typeof el.className === "string" ? el.className : "";
  if (!className) return false;
  const tokens = className.split(/\s+/);
  for (const cls of classes) {
    if (tokens.includes(cls)) return true;
  }
  return false;
}

function isEmptyVisualNode(el: HTMLElement): boolean {
  const childCount = el.children?.length ?? 0;
  if (childCount > 0) return false;
  const text = (el.textContent ?? "").trim();
  if (text.length > 0) return false;
  const tag = (el.tagName ?? "").toUpperCase();
  if (tag === "SVG" || tag === "IMG" || tag === "CANVAS") return false;
  return true;
}

/**
 * Find the empty horizontal band inside Steam's bottom BasicFooter (between the left
 * `[STEAM] MENU` button and the right-hand `FooterLegend` / `[•••] QUICK ACCESS` buttons)
 * so preview shortcuts can sit seamlessly inside the bottom bar without mutating Steam's DOM.
 */
export function computeFooterHintsSlot(
  footerEl: HTMLElement,
  footerSpacerClasses: readonly string[],
  footerLegendClasses: readonly string[]
): FooterHintsSlot | null {
  if (typeof footerEl.getBoundingClientRect !== "function") return null;
  const footerRect = footerEl.getBoundingClientRect();
  if (footerRect.width < 400 || footerRect.height < 24) return null;

  // Strategy 1: Explicit empty Spacer element inside BasicFooter
  for (const cls of footerSpacerClasses) {
    if (!VALID_CLASS_TOKEN_RE.test(cls)) continue;
    try {
      const spacer = footerEl.querySelector?.(
        `.${escapeCssClassToken(cls)}`
      ) as HTMLElement | null;
      if (
        spacer &&
        typeof spacer.getBoundingClientRect === "function" &&
        isEmptyVisualNode(spacer)
      ) {
        const sr = spacer.getBoundingClientRect();
        if (sr.width >= MIN_FOOTER_SLOT_WIDTH) {
          return {
            left: Math.round(sr.left + 8),
            top: Math.round(footerRect.top),
            width: Math.round(sr.width - 16),
            height: Math.round(footerRect.height),
          };
        }
      }
    } catch {
      // Ignore selector error
    }
  }

  // Strategy 2: Collect occupied horizontal segments of visible buttons/legends and pick widest gap
  const segments: Array<[number, number]> = [];
  const collect = (node: HTMLElement, depth: number) => {
    if (typeof node.getBoundingClientRect !== "function") return;
    if (hasAnyClass(node, footerSpacerClasses) && isEmptyVisualNode(node)) {
      return;
    }
    const rect = node.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return;

    const children = node.children ? Array.from(node.children) : [];
    const shouldDescend =
      depth < 3 &&
      children.length > 0 &&
      (depth === 0 ||
        hasAnyClass(node, footerLegendClasses) ||
        rect.width > 240);

    if (shouldDescend) {
      let pushedChild = false;
      const before = segments.length;
      for (const child of children) {
        collect(child as HTMLElement, depth + 1);
      }
      pushedChild = segments.length > before;
      if (!pushedChild && !isEmptyVisualNode(node)) {
        segments.push([rect.left, rect.right]);
      }
      return;
    }

    if (!isEmptyVisualNode(node)) {
      segments.push([rect.left, rect.right]);
    }
  };

  collect(footerEl, 0);

  if (segments.length === 0) {
    return null;
  }

  segments.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of segments) {
    if (merged.length === 0 || start > merged[merged.length - 1][1] + 2) {
      merged.push([start, end]);
    } else {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], end);
    }
  }

  let bestStart = 0;
  let bestEnd = 0;
  const considerGap = (rawStart: number, rawEnd: number) => {
    const s = Math.max(footerRect.left + 12, rawStart);
    const e = Math.min(footerRect.right - 12, rawEnd);
    if (e - s > bestEnd - bestStart) {
      bestStart = s;
      bestEnd = e;
    }
  };

  considerGap(footerRect.left + 12, merged[0][0]);
  for (let i = 0; i < merged.length - 1; i += 1) {
    considerGap(merged[i][1], merged[i + 1][0]);
  }
  considerGap(merged[merged.length - 1][1], footerRect.right - 12);

  if (bestEnd - bestStart < MIN_FOOTER_SLOT_WIDTH) {
    return null;
  }

  return {
    left: Math.round(bestStart + 10),
    top: Math.round(footerRect.top),
    width: Math.round(bestEnd - bestStart - 20),
    height: Math.round(footerRect.height),
  };
}

/**
 * Measure Steam's live top Header and bottom BasicFooter chrome so the Split-Screen Inspector
 * aligns pixel-flush between them and controller shortcuts can render inside the bottom bar.
 */
export function resolveSteamChromeMetrics(
  spDoc: Document,
  chromeClasses: SteamChromeClasses,
  viewportWidth: number,
  viewportHeight: number,
  portalRootId: string
): SteamChromeMetrics {
  const portalRoot = spDoc.getElementById?.(portalRootId) ?? null;

  const headerEl = resolveSplitHeaderElement(
    spDoc,
    chromeClasses.headerAnchorClasses,
    viewportWidth,
    portalRootId
  );

  let headerHeight = DEFAULT_CHROME_MARGIN;
  if (headerEl) {
    try {
      const hr = headerEl.getBoundingClientRect();
      if (hr.bottom >= 28 && hr.bottom <= 72) {
        headerHeight = Math.round(hr.bottom);
      }
    } catch {
      // Fallback to default
    }
  }

  let footerEl: HTMLElement | null = null;
  const footerSelectors: string[] = [];
  for (const cls of chromeClasses.footerClasses) {
    if (VALID_CLASS_TOKEN_RE.test(cls)) {
      footerSelectors.push(`.${escapeCssClassToken(cls)}`);
    }
  }
  footerSelectors.push("[class*='BasicFooter']");

  for (const selector of footerSelectors) {
    try {
      const nodes = spDoc.querySelectorAll?.(selector);
      if (!nodes) continue;
      for (let i = 0; i < nodes.length; i += 1) {
        const el = nodes[i] as HTMLElement;
        if (
          isPortalOrRoot(el, spDoc, portalRoot) ||
          hasAnyClass(el, chromeClasses.quickAccessFooterClasses)
        ) {
          continue;
        }
        if (typeof el.getBoundingClientRect !== "function") continue;
        const rect = el.getBoundingClientRect();
        if (
          rect.width >= viewportWidth * 0.9 &&
          rect.height >= 26 &&
          rect.height <= 72 &&
          rect.bottom >= viewportHeight - 12 &&
          rect.top >= viewportHeight - 80
        ) {
          footerEl = el;
          break;
        }
      }
      if (footerEl) break;
    } catch {
      // Ignore selector errors
    }
  }

  let footerHeight = DEFAULT_CHROME_MARGIN;
  let footerHintsSlot: FooterHintsSlot | null = null;
  if (footerEl) {
    try {
      const fr = footerEl.getBoundingClientRect();
      const computedFooterHeight = Math.round(viewportHeight - fr.top);
      if (computedFooterHeight >= 26 && computedFooterHeight <= 72) {
        footerHeight = computedFooterHeight;
      }
      footerHintsSlot = computeFooterHintsSlot(
        footerEl,
        chromeClasses.footerSpacerClasses,
        chromeClasses.footerLegendClasses
      );
    } catch {
      // Fallback to default
    }
  }

  return {
    headerEl,
    footerEl,
    headerHeight,
    footerHeight,
    footerHintsSlot,
  };
}

export function describeSplitHost(
  el: HTMLElement | null,
  mode: SplitHostMode | null
): string {
  if (!el) return "none";
  const tag = el.tagName ? el.tagName.toLowerCase() : "el";
  const cls =
    typeof el.className === "string"
      ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".")
      : "";
  let sizeStr = "";
  try {
    const rect = el.getBoundingClientRect();
    sizeStr = `${Math.round(rect.width)}x${Math.round(rect.height)}@${Math.round(rect.left)}`;
  } catch {
    // Ignore
  }
  return `${tag}${cls ? `.${cls}` : ""} (${mode ?? "?"}, ${sizeStr || "?"})`;
}
