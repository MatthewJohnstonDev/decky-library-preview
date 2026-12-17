import type { ReactNode } from "react";
import ReactDOM from "react-dom";
import { findModule } from "@decky/ui";

interface ReactRoot {
  render(node: ReactNode): void;
  unmount(): void;
}

interface ReactDomCompat {
  render?: (node: ReactNode, container: Element) => void;
  unmountComponentAtNode?: (container: Element) => boolean;
  createRoot?: (container: Element) => ReactRoot;
}

/**
 * Render into a standalone container on every Steam client generation.
 *
 * Older clients ship React 18 or earlier with the legacy `ReactDOM.render`. React 19 removed it,
 * and Decky's `react-dom` global has no `createRoot`, so it must be looked up in Steam's modules.
 */
export function mountRoot(node: ReactNode, container: Element): () => void {
  const dom = ReactDOM as unknown as ReactDomCompat;
  if (typeof dom.render === "function") {
    dom.render(node, container);
    return () => {
      dom.unmountComponentAtNode?.(container);
    };
  }

  const client: ReactDomCompat | undefined =
    typeof dom.createRoot === "function"
      ? dom
      : findModule((m: any) => typeof m?.createRoot === "function");
  if (!client?.createRoot) {
    throw new Error("No supported React root API found");
  }
  const root = client.createRoot(container);
  root.render(node);
  return () => root.unmount();
}
