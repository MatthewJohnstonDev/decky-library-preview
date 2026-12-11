import {
  footerClasses,
  gamepadLibraryClasses,
  gamepadTabbedPageClasses,
  searchBarClasses,
} from "@decky/ui";
import { sanitizeClassTokens, type SteamChromeClasses } from "./splitHostCore";

export {
  SPLIT_ACTIVE_CLASS,
  SPLIT_HEADER_ATTR,
  SPLIT_HOST_ATTR,
  SPLIT_WIDTH_CSS_VAR,
  buildSplitActiveCss,
  classifySplitHostMode,
  computeFooterHintsSlot,
  describeSplitHost,
  escapeCssClassToken,
  resolveSplitHeaderElement,
  resolveSplitHostElement,
  resolveSteamChromeMetrics,
  sanitizeClassTokens,
  type FooterHintsSlot,
  type SplitHostMode,
  type SteamChromeClasses,
  type SteamChromeMetrics,
} from "./splitHostCore";

/**
 * Resolve Steam Gaming Mode's runtime hashed class names for Library content containers
 * in priority order. Intentionally excludes `BasicHome` / outer shell wrappers so only
 * the inner Library view is narrowed while Steam's header, footer, and background stay intact.
 */
export function resolveSteamSplitClasses(): string[] {
  const raw: unknown[] = [];

  try {
    raw.push(gamepadLibraryClasses?.GamepadLibrary);
  } catch {
    // Ignore outside Steam runtime
  }
  try {
    raw.push(gamepadTabbedPageClasses?.GamepadTabbedPage);
  } catch {
    // Ignore outside Steam runtime
  }
  try {
    raw.push(gamepadLibraryClasses?.CollectionContents);
  } catch {
    // Ignore outside Steam runtime
  }

  return sanitizeClassTokens(raw);
}

/**
 * Resolve Steam Gaming Mode's Header and Footer class names for seamless chrome alignment
 * and bottom-bar controller shortcut placement.
 */
export function resolveSteamChromeClasses(): SteamChromeClasses {
  const safeGet = (fn: () => unknown): unknown => {
    try {
      return fn();
    } catch {
      return undefined;
    }
  };

  return {
    headerAnchorClasses: sanitizeClassTokens([
      safeGet(() => searchBarClasses?.SearchAndTitleContainer),
      safeGet(() => searchBarClasses?.SearchBox),
    ]),
    footerClasses: sanitizeClassTokens([
      safeGet(() => footerClasses?.BasicFooter),
    ]),
    quickAccessFooterClasses: sanitizeClassTokens([
      safeGet(() => footerClasses?.QuickAccessFooter),
    ]),
    footerSpacerClasses: sanitizeClassTokens([
      safeGet(() => footerClasses?.Spacer),
    ]),
    footerLegendClasses: sanitizeClassTokens([
      safeGet(() => footerClasses?.FooterLegend),
    ]),
  };
}
