import {
  gamepadLibraryClasses,
  gamepadTabbedPageClasses,
} from "@decky/ui";
import { sanitizeClassTokens } from "./splitHostCore";

export {
  SPLIT_ACTIVE_CLASS,
  SPLIT_HOST_ATTR,
  SPLIT_WIDTH_CSS_VAR,
  buildSplitActiveCss,
  classifySplitHostMode,
  describeSplitHost,
  escapeCssClassToken,
  resolveSplitHostElement,
  sanitizeClassTokens,
  type SplitHostMode,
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
