export const SPLIT_ACTIVE_CLASS = "dlp-split-active";
export const SPLIT_WIDTH_CSS_VAR = "--dlp-split-width";
export const SPLIT_HOST_ATTR = "data-dlp-split-host";

export type SplitHostMode = "flow" | "abs";

const VALID_CLASS_TOKEN_RE = /^[A-Za-z_-][A-Za-z0-9_-]{1,120}$/;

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
 * whenever `html.dlp-split-active` is enabled.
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
  width: calc(100vw - var(${SPLIT_WIDTH_CSS_VAR}, 460px)) !important;
  max-width: calc(100vw - var(${SPLIT_WIDTH_CSS_VAR}, 460px)) !important;
  margin-left: 0 !important;
  margin-right: auto !important;
  box-sizing: border-box !important;
  overflow-x: hidden !important;
}

html.${SPLIT_ACTIVE_CLASS} [${SPLIT_HOST_ATTR}="abs"] {
  left: 0 !important;
  right: auto !important;
  width: calc(100vw - var(${SPLIT_WIDTH_CSS_VAR}, 460px)) !important;
  max-width: calc(100vw - var(${SPLIT_WIDTH_CSS_VAR}, 460px)) !important;
  margin-left: 0 !important;
  margin-right: auto !important;
  box-sizing: border-box !important;
  overflow-x: hidden !important;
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

function isSafeSplitHost(
  el: HTMLElement | null | undefined,
  spDoc: Document,
  viewportWidth: number,
  portalRoot: HTMLElement | null
): el is HTMLElement {
  if (!el || el === spDoc.body || el === spDoc.documentElement) {
    return false;
  }
  if (el.id === "root") {
    return false;
  }
  if (
    portalRoot &&
    (el === portalRoot ||
      (typeof el.contains === "function" && el.contains(portalRoot)))
  ) {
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
    if (
      cur.id === "root" ||
      (portalRoot &&
        (cur === portalRoot ||
          (typeof cur.contains === "function" && cur.contains(portalRoot))))
    ) {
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
