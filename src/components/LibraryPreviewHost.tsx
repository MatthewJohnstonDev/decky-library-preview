import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { diagnosticsStore } from "../diagnosticsStore";
import {
  previewController,
  type PreviewOverlayState,
} from "../previewController";
import { getShortcutLabel, PREVIEW_KEY } from "../utils/reviewHelpers";
import { ShortcutButton } from "./ShortcutButton";
import { PreviewCard } from "./PreviewCard";

interface ErrorBoundaryState {
  hasError: boolean;
}

export class PreviewErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    // Closing the session gives the library its full width back and lets the next open try again.
    previewController.closeAfterRenderError(error);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

function useControllerState(): PreviewOverlayState {
  const [state, setState] = useState<PreviewOverlayState>(() =>
    previewController.getState()
  );

  useEffect(() => {
    return previewController.subscribe(setState);
  }, []);

  return state;
}

const OverlayContent: React.FC<{ state: PreviewOverlayState }> = ({ state }) => {
  if (!state.settings.enabled) {
    return null;
  }

  if (state.activeTarget) {
    return (
      <PreviewErrorBoundary>
        <PreviewCard
          target={state.activeTarget}
          keyboardActive={state.keyboardActive}
          storeAppId={state.activeStoreAppId}
          viewport={state.viewport}
          preview={state.activePreview}
          localOverview={state.activeLocalOverview}
          hltb={state.activeHltb}
          trailerMutedOverride={state.activeTrailerMuted}
          trailerFailed={state.activeTrailerFailed}
          onTrailerFailed={(failed) => previewController.setTrailerFailed(failed)}
          mediaCycleIndex={state.activeMediaCycleIndex}
          deferTrailer={state.deferTrailer}
          offline={state.offline}
          cachedHeader={state.cachedHeader}
          chromeHeaderHeight={state.chromeHeaderHeight}
          chromeFooterHeight={state.chromeFooterHeight}
          footerHintsSlot={state.footerHintsSlot}
          menuOpen={state.menuOpen}
          settings={state.settings}
        />
      </PreviewErrorBoundary>
    );
  }

  const toggleLabel = getShortcutLabel(state.settings.toggleShortcut, state.keyboardActive ? PREVIEW_KEY : undefined);
  if (state.focusedPrompt && state.settings.showTriggerPrompt && toggleLabel) {
    if (state.footerHintsSlot) {
      return (
        <div
          className={`dlp-footer-bar-hints${state.settings.reduceMotion ? " dlp-reduce-motion" : ""}`}
          style={{
            left: `${state.footerHintsSlot.left}px`,
            top: `${state.footerHintsSlot.top}px`,
            width: `${state.footerHintsSlot.width}px`,
            height: `${state.footerHintsSlot.height}px`,
          }}
        >
          <ShortcutButton action="preview" shortcut={toggleLabel} variant="footer">Preview</ShortcutButton>
        </div>
      );
    }

    return (
      <div className={state.settings.reduceMotion ? "dlp-reduce-motion" : undefined}>
        <ShortcutButton action="preview" shortcut={toggleLabel} variant="prompt">
          Preview
          {state.focusedPrompt.title && (
            <span className="dlp-prompt-title"> · {state.focusedPrompt.title}</span>
          )}
        </ShortcutButton>
      </div>
    );
  }

  return null;
};

/**
 * Direct overlay component used by the fallback React root inside #decky-library-preview-root.
 */
export const PreviewOverlay: React.FC = () => {
  const state = useControllerState();
  return <OverlayContent state={state} />;
};

/**
 * Global component registered via routerHook.addGlobalComponent.
 * Portals the Split-Screen Inspector (or footer shortcut prompt) into the SP document body without taking focus.
 */
export const LibraryPreviewHost: React.FC = () => {
  const state = useControllerState();

  useEffect(() => {
    diagnosticsStore.update({
      hostMounted: true,
      renderMode: "global",
    });
    previewController.releaseFallback();
    return () => {
      diagnosticsStore.update({
        hostMounted: false,
      });
    };
  }, []);

  if (!state.portalContainer) {
    return null;
  }

  return createPortal(<OverlayContent state={state} />, state.portalContainer);
};
