import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { diagnosticsStore } from "../diagnosticsStore";
import {
  previewController,
  type PreviewOverlayState,
} from "../previewController";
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

/**
 * Direct overlay component used by the fallback ReactDOM.render path inside #decky-library-preview-root.
 */
export const PreviewOverlay: React.FC = () => {
  const state = useControllerState();

  if (!state.activeTarget || !state.settings.enabled) {
    return null;
  }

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
        trailerMutedOverride={state.activeTrailerMuted}
        settings={state.settings}
        onPrimaryAction={() => previewController.triggerPrimaryAction()}
        onRevealedChange={(rev) => {
          if (state.activeTarget) {
            previewController.setCardRevealed(state.activeTarget.appId, rev);
          }
        }}
      />
    </PreviewErrorBoundary>
  );
};

/**
 * Global component registered via routerHook.addGlobalComponent.
 * Portals the PreviewCard into the SP document body without taking focus.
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

  if (!state.portalContainer || !state.activeTarget || !state.settings.enabled) {
    return null;
  }

  return createPortal(
    <PreviewErrorBoundary>
      <PreviewCard
        target={state.activeTarget}
        viewport={state.viewport}
        preview={state.activePreview}
        localOverview={state.activeLocalOverview}
        hltb={state.activeHltb}
        achievements={state.activeAchievements}
        minHoverElapsed={state.activeMinHoverElapsed}
        trailerMutedOverride={state.activeTrailerMuted}
        settings={state.settings}
        onPrimaryAction={() => previewController.triggerPrimaryAction()}
        onRevealedChange={(rev) => {
          if (state.activeTarget) {
            previewController.setCardRevealed(state.activeTarget.appId, rev);
          }
        }}
      />
    </PreviewErrorBoundary>,
    state.portalContainer
  );
};
