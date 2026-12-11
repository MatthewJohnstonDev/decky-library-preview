import {
  gamepadLibraryClasses,
  gamepadUIClasses,
} from "@decky/ui";

export const SPLIT_ACTIVE_CLASS = "dlp-split-active";
export const SPLIT_WIDTH_CSS_VAR = "--dlp-split-width";
export const SPLIT_FALLBACK_HOST_ATTR = "data-dlp-split-host";

const VALID_CLASS_TOKEN_RE = /^[A-Za-z_-][A-Za-z0-9_-]{1,120}$/;

export function escapeCssClassToken(token: string): string {
  return token.replace(/([^A-Za-z0-9_-])/g, "\\$1");
}

/**
 * Resolve Steam Gaming Mode's runtime hashed class names for Library and Home root containers.
 */
export function resolveSteamSplitClasses(): string[] {
  const tokens = new Set<string>();
  const addRaw = (raw: unknown) => {
    if (typeof raw !== "string") return;
    for (const part of raw.trim().split(/\s+/)) {
      if (VALID_CLASS_TOKEN_RE.test(part)) {
        tokens.add(part);
      }
    }
  };

  try {
    addRaw(gamepadLibraryClasses?.GamepadLibrary);
  } catch {
    // Ignore outside Steam runtime
  }
  try {
    addRaw(gamepadUIClasses?.BasicHome);
  } catch {
    // Ignore outside Steam runtime
  }

  return Array.from(tokens).sort();
}

/**
 * Build CSS rules that smoothly narrow Steam's Library / Home content container
 * whenever `html.dlp-split-active` is enabled, leaving Steam's top header,
 * bottom footer, side menus, and modals untouched.
 */
export function buildSplitActiveCss(steamClasses: readonly string[]): string {
  const selectors: string[] = [
    `html.${SPLIT_ACTIVE_CLASS} [${SPLIT_FALLBACK_HOST_ATTR}="1"]`,
  ];

  for (const cls of steamClasses) {
    if (VALID_CLASS_TOKEN_RE.test(cls)) {
      selectors.push(`html.${SPLIT_ACTIVE_CLASS} .${escapeCssClassToken(cls)}`);
    }
  }

  return `
${selectors.join(",\n")} {
  width: calc(100vw - var(${SPLIT_WIDTH_CSS_VAR}, 460px)) !important;
  max-width: calc(100vw - var(${SPLIT_WIDTH_CSS_VAR}, 460px)) !important;
  right: var(${SPLIT_WIDTH_CSS_VAR}, 460px) !important;
  box-sizing: border-box !important;
  overflow-x: hidden !important;
}
`;
}

/**
 * Check whether the focused card is already inside one of Steam's known split-target classes.
 */
export function isInsideKnownSplitContainer(
  el: HTMLElement | null | undefined,
  steamClasses: readonly string[]
): boolean {
  if (!el || steamClasses.length === 0) return false;
  for (const cls of steamClasses) {
    try {
      if (el.closest?.(`.${escapeCssClassToken(cls)}`)) {
        return true;
      }
    } catch {
      // Ignore selector error
    }
  }
  return false;
}

/**
 * Fallback for non-standard pages (e.g. custom plugin routes like Wishlist Browser):
 * walk up from the focused card to locate its full-width scrollable page container
 * without touching document.body or Steam's global shell.
 */
export function findSplitFallbackHost(
  cardEl: HTMLElement | null | undefined,
  spDoc: Document,
  viewportWidth: number,
  portalRootId: string
): HTMLElement | null {
  if (!cardEl || !spDoc.body) return null;
  const portalRoot = spDoc.getElementById(portalRootId);
  let bestCandidate: HTMLElement | null = null;
  let cur: HTMLElement | null = cardEl.parentElement;

  for (let depth = 0; depth < 14 && cur && cur !== spDoc.body; depth += 1) {
    if (portalRoot && (cur === portalRoot || cur.contains(portalRoot))) {
      break;
    }
    if (typeof cur.getBoundingClientRect === "function") {
      const rect = cur.getBoundingClientRect();
      if (rect.width >= viewportWidth * 0.88 && rect.height >= 360) {
        const style = spDoc.defaultView?.getComputedStyle?.(cur);
        const isScrollOrAbs =
          style?.overflowY === "auto" ||
          style?.overflowY === "scroll" ||
          style?.position === "absolute";
        if (isScrollOrAbs) {
          bestCandidate = cur;
        }
      }
    }
    cur = cur.parentElement;
  }

  return bestCandidate;
}
