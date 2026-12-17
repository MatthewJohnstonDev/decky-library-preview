import React from "react";
import { definePlugin, routerHook } from "@decky/api";
import { FaPlayCircle } from "react-icons/fa";
import {
  LibraryPreviewHost,
  PreviewOverlay,
} from "./components/LibraryPreviewHost";
import { SettingsPanel } from "./components/SettingsPanel";
import { previewController } from "./previewController";
import { mountRoot } from "./utils/mountRoot";

const GLOBAL_COMPONENT_NAME = "LibraryPreviewHost";

function mountFallbackOverlay(container: HTMLElement): () => void {
  return mountRoot(<PreviewOverlay />, container);
}

export default definePlugin(() => {
  previewController.start(mountFallbackOverlay);
  routerHook.addGlobalComponent(GLOBAL_COMPONENT_NAME, LibraryPreviewHost);

  return {
    name: "Library Preview",
    icon: <FaPlayCircle />,
    content: <SettingsPanel />,
    onDismount() {
      previewController.stop();
      routerHook.removeGlobalComponent(GLOBAL_COMPONENT_NAME);
    },
  };
});
