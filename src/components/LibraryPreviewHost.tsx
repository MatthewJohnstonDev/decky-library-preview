import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { diagnosticsStore } from "../diagnosticsStore";
import {
  previewController,
  type PreviewOverlayState,
} from "../previewController";
import { getShortcutLabel } from "../utils/reviewHelpers";
import { PreviewCard } from "./PreviewCard";

interface ErrorBoundaryState {
  hasError: boolean;
}

class PreviewErrorBoundary extends React.Component<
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
    diagnosticsStore.update({
      lastError: `Render error: ${error?.message || String(error)}`,
    });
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
          viewport={state.viewport}
          preview={state.activePreview}
          localOverview={state.activeLocalOverview}
          hltb={state.activeHltb}
          achievements={state.activeAchievements}
          minHoverElapsed={state.activeMinHoverElapsed}
          sessionOpen={state.sessionOpen}
          trailerMutedOverride={state.activeTrailerMuted}
          mediaCycleIndex={state.activeMediaCycleIndex}
          previousDockSide={state.activeDockSide}
          chromeHeaderHeight={state.chromeHeaderHeight}
          chromeFooterHeight={state.chromeFooterHeight}
          footerHintsSlot={state.footerHintsSlot}
          settings={state.settings}
          onRevealedChange={(rev) => {
            if (state.activeTarget) {
              previewController.setCardRevealed(state.activeTarget.appId, rev);
            }
          }}
          onDockSideChange={(side) => {
            previewController.setDockSide(side);
          }}
        />
      </PreviewErrorBoundary>
    );
  }

  const toggleLabel = getShortcutLabel(state.settings.toggleShortcut);
  if (
    state.focusedPrompt &&
    state.settings.showTriggerPrompt &&
    state.settings.triggerMode !== "auto" &&
    toggleLabel
  ) {
    if (state.footerHintsSlot) {
      return (
        <div
          className="dlp-footer-bar-hints"
          aria-hidden="true"
          style={{
            left: `${state.footerHintsSlot.left}px`,
            top: `${state.footerHintsSlot.top}px`,
            width: `${state.footerHintsSlot.width}px`,
            height: `${state.footerHintsSlot.height}px`,
          }}
        >
          <span className="dlp-footer-bar-item">
            <span className="dlp-footer-bar-key">{toggleLabel}</span>
            <span>Preview</span>
          </span>
        </div>
      );
    }

    return (
      <div className="dlp-prompt-pill" aria-hidden="true">
        <span className="dlp-badge-key">{toggleLabel}</span>
        <span>Preview</span>
        {state.focusedPrompt.title && (
          <span className="dlp-prompt-title">· {state.focusedPrompt.title}</span>
        )}
      </div>
    );
  }

  return null;
};

/**
 * Direct overlay component used by the fallback ReactDOM.render path inside #decky-library-preview-root.
 */
export const PreviewOverlay: React.FC = () => {
  const state = useControllerState();
  return <OverlayContent state={state} />;
};

/**
 * Global component registered via routerHook.addGlobalComponent.
 * Portals the PreviewCard (or subtle trigger prompt) into the SP document body without taking focus.
 */
export const LibraryPreviewHost: React.FC = () => {
  const state = useControllerState();

  useEffect(() => {
    diagnosticsStore.update({
      hostMounted: true,
      renderMode: "global",
    });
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
