// Steam's gamepad context menu has carried this unhashed class on every client generation.
export const CONTEXT_MENU_CLASS = "BasicUIContextMenu";
// Steam draws its modal overlay, including the context menu's backdrop, at this z-index.
export const STEAM_MODAL_LAYER = 1500;

const OVERLAY_SELECTOR =
  ".ModalOverlayContent, .FullModalOverlay, [role='dialog'][aria-modal='true']";

function isVisible(el: Element): boolean {
  if (typeof (el as HTMLElement).getBoundingClientRect !== "function") return false;
  const rect = (el as HTMLElement).getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

/**
 * The context menu Steam opens over a game, if one is showing. `hashedClasses` are extra
 * class names, already checked with `sanitizeClassTokens`.
 */
export function findOpenContextMenu(
  doc: Document,
  hashedClasses: readonly string[] = []
): Element | null {
  let menus: ArrayLike<Element>;
  try {
    menus = doc.querySelectorAll(
      [CONTEXT_MENU_CLASS, ...hashedClasses].map((cls) => `.${cls}`).join(", ")
    );
  } catch {
    // A hashed class that isn't a valid selector must not hide the stable one.
    menus = doc.querySelectorAll(`.${CONTEXT_MENU_CLASS}`);
  }
  for (let i = 0; i < menus.length; i += 1) {
    if (isVisible(menus[i])) return menus[i];
  }
  return null;
}

/**
 * Find a visible Steam dialog. The context menu opens inside Steam's modal overlay too,
 * so the overlay and backdrop that hold it don't count.
 */
export function findBlockingOverlay(doc: Document, menu: Element | null): Element | null {
  const overlays = doc.querySelectorAll(OVERLAY_SELECTOR);
  for (let i = 0; i < overlays.length; i += 1) {
    const overlay = overlays[i];
    if (!isVisible(overlay)) continue;
    if (menu && (overlay.contains(menu) ||
        overlay.classList?.contains("ModalOverlayBackground"))) {
      continue;
    }
    return overlay;
  }
  return null;
}

function createsStackingContext(style: CSSStyleDeclaration): boolean {
  const value = (key: keyof CSSStyleDeclaration, fallback: string) =>
    String(style[key] ?? "") || fallback;
  const position = value("position", "static");
  return (
    position === "fixed" ||
    position === "sticky" ||
    (position !== "static" && value("zIndex", "auto") !== "auto") ||
    Number(value("opacity", "1")) < 1 ||
    value("transform", "none") !== "none" ||
    value("filter", "none") !== "none" ||
    value("isolation", "auto") === "isolate" ||
    /\b(?:transform|opacity|filter)\b/.test(value("willChange", "auto")) ||
    /\b(?:paint|layout|strict|content)\b/.test(value("contain", "none"))
  );
}

/**
 * Choose a z-index that places a fixed child of <body> just under the layer that paints `el`.
 * The outermost element that starts a stacking context decides where everything inside it is
 * painted. If that can't be measured, or nothing can go under it, use Steam's usual layer.
 */
export function layerBelow(el: Element | null): number {
  const doc = el?.ownerDocument;
  const view = doc?.defaultView;
  let layer: number | null = null;
  try {
    for (let cur = el; cur && cur !== doc?.body && cur !== doc?.documentElement;
         cur = cur.parentElement) {
      const style = view?.getComputedStyle?.(cur);
      if (!style) break;
      if (createsStackingContext(style)) {
        const z = Number.parseInt(String(style.zIndex), 10);
        layer = Number.isFinite(z) ? z : 0;
      }
    }
  } catch {
    layer = null;
  }
  return (layer !== null && layer >= 1 ? layer : STEAM_MODAL_LAYER) - 1;
}
