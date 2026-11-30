import React, { useEffect, useState } from "react";
import {
  ButtonItem,
  DropdownItem,
  PanelSection,
  PanelSectionRow,
  SliderField,
  ToggleField,
  type DropdownOption,
  type NotchLabel,
} from "@decky/ui";
import { clearPreviewCache, fetchCacheStats } from "../api";
import {
  diagnosticsStore,
  type DiagnosticsSnapshot,
} from "../diagnosticsStore";
import { previewController } from "../previewController";
import { settingsStore } from "../settingsStore";
import type {
  ActionShortcutMode,
  CacheStats,
  CardHeightMode,
  CardPositionMode,
  HltbDisplayMode,
  MuteShortcutMode,
  PluginSettings,
  TrailerResolution,
} from "../types";

const ACTION_SHORTCUT_OPTIONS: DropdownOption[] = [
  { data: "x", label: "X Button" },
  { data: "y", label: "Y Button" },
  { data: "start", label: "Menu (≡) Button" },
  { data: "r3", label: "Right Stick Click (R3)" },
  { data: "none", label: "Click / Touch Only" },
];

const MUTE_SHORTCUT_OPTIONS: DropdownOption[] = [
  { data: "y", label: "Y Button" },
  { data: "l3", label: "Left Stick Click (L3)" },
  { data: "r3", label: "Right Stick Click (R3)" },
  { data: "none", label: "Disabled" },
];

const HEIGHT_MODE_OPTIONS: DropdownOption[] = [
  { data: "auto", label: "Auto" },
  { data: "manual", label: "Manual" },
];

const POSITION_OPTIONS: DropdownOption[] = [
  { data: "over_card", label: "Over Hovered Card" },
  { data: "center", label: "Center of Screen" },
  { data: "top_right", label: "Top Right" },
  { data: "bottom_right", label: "Bottom Right" },
  { data: "bottom_center", label: "Bottom Center" },
];

const HLTB_OPTIONS: DropdownOption[] = [
  { data: "off", label: "Off" },
  { data: "main", label: "Main Story" },
  { data: "main_extra", label: "Main + Extra" },
  { data: "completionist", label: "Completionist" },
  { data: "all", label: "All Styles" },
];

const RESOLUTION_OPTIONS: TrailerResolution[] = [360, 480, 720, 1080];
const RESOLUTION_NOTCHES: NotchLabel[] = RESOLUTION_OPTIONS.map((res, idx) => ({
  notchIndex: idx,
  label: `${res}p`,
  value: idx,
}));

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const SettingsPanel: React.FC = () => {
  const [settings, setSettings] = useState<PluginSettings>(() =>
    settingsStore.getSnapshot()
  );
  const [diagnostics, setDiagnostics] = useState<DiagnosticsSnapshot>(() =>
    diagnosticsStore.getSnapshot()
  );
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [clearing, setClearing] = useState(false);

  const refreshStats = async () => {
    try {
      const stats = await fetchCacheStats();
      setCacheStats(stats);
    } catch {
      // Ignore stats errors
    }
  };

  useEffect(() => {
    void settingsStore.init();
    const unsubSettings = settingsStore.subscribe(setSettings);
    const unsubDiagnostics = diagnosticsStore.subscribe(setDiagnostics);
    void refreshStats();
    return () => {
      unsubSettings();
      unsubDiagnostics();
    };
  }, []);

  const update = (patch: Partial<PluginSettings>) => {
    void settingsStore.setPatch(patch);
  };

  const handleClearCache = async () => {
    setClearing(true);
    try {
      previewController.clearMemoryCache();
      await clearPreviewCache();
      previewController.clearMemoryCache();
      await refreshStats();
    } finally {
      setClearing(false);
    }
  };

  const resIndex = Math.max(
    0,
    RESOLUTION_OPTIONS.indexOf(settings.maxResolution)
  );

  return (
    <div>
      <PanelSection title="Status & Diagnostics">
        <PanelSectionRow>
          <div
            style={{
              fontSize: "11px",
              opacity: 0.85,
              lineHeight: 1.45,
              padding: "4px 0",
              wordBreak: "break-word",
            }}
          >
            <div>
              <strong>SP Window:</strong>{" "}
              {diagnostics.spConnected
                ? `Connected (${diagnostics.windowTitle || "SP"})`
                : "Waiting..."}
            </div>
            <div>
              <strong>Renderer:</strong> {diagnostics.renderMode} ·{" "}
              <strong>Backend:</strong> {diagnostics.backendStatus}
            </div>
            <div>
              <strong>Route:</strong> {diagnostics.route || "(none)"} (
              {diagnostics.routeAllowed ? "Allowed" : "Blocked"})
            </div>
            <div>
              <strong>Focused:</strong> {diagnostics.focusedSummary}
            </div>
            <div>
              <strong>State:</strong>{" "}
              {diagnostics.lastAppId
                ? `${diagnostics.lastTitle || "App"} #${diagnostics.lastAppId} · `
                : ""}
              {diagnostics.lastState}
            </div>
            {diagnostics.lastError && (
              <div style={{ color: "#f08a7c", marginTop: "2px" }}>
                <strong>Error:</strong> {diagnostics.lastError}
              </div>
            )}
          </div>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem
            layout="below"
            onClick={() => previewController.triggerTestPreview()}
          >
            Test Preview Now
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title="General">
        <PanelSectionRow>
          <ToggleField
            label="Enable Library Preview"
            description="Expand focused game cards with store info and trailers."
            checked={settings.enabled}
            onChange={(enabled) => update({ enabled })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <SliderField
            label="Hover Delay"
            description="How long to hold focus on a card before expanding."
            layout="below"
            value={settings.hoverDelayMs}
            min={500}
            max={3000}
            step={250}
            showValue
            valueSuffix=" ms"
            onChange={(hoverDelayMs) => update({ hoverDelayMs })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <DropdownItem
            label="HowLongToBeat Time"
            description="Show completion time estimates inside the preview card."
            layout="below"
            childrenContainerWidth="max"
            rgOptions={HLTB_OPTIONS}
            selectedOption={settings.hltbDisplay}
            onChange={(opt) =>
              update({ hltbDisplay: opt.data as HltbDisplayMode })
            }
          />
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title="Card Layout & Formatting">
        <PanelSectionRow>
          <DropdownItem
            label="Card Position"
            description="Anchor over the focused tile, center on screen, or pin to a corner."
            layout="below"
            childrenContainerWidth="max"
            rgOptions={POSITION_OPTIONS}
            selectedOption={settings.cardPosition}
            onChange={(opt) =>
              update({ cardPosition: opt.data as CardPositionMode })
            }
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <SliderField
            label="Card Width"
            layout="below"
            value={settings.cardWidth}
            min={280}
            max={900}
            step={20}
            showValue
            valueSuffix=" px"
            onChange={(cardWidth) => update({ cardWidth })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <DropdownItem
            label="Card Height"
            description="Auto sizes the card to fit its content; Manual sets a fixed height."
            layout="below"
            childrenContainerWidth="max"
            rgOptions={HEIGHT_MODE_OPTIONS}
            selectedOption={settings.cardHeightMode}
            onChange={(opt) =>
              update({ cardHeightMode: opt.data as CardHeightMode })
            }
          />
        </PanelSectionRow>

        {settings.cardHeightMode === "manual" && (
          <PanelSectionRow>
            <SliderField
              label="Manual Height"
              layout="below"
              value={settings.cardHeight}
              min={240}
              max={720}
              step={20}
              showValue
              valueSuffix=" px"
              onChange={(cardHeight) => update({ cardHeight })}
            />
          </PanelSectionRow>
        )}

        <PanelSectionRow>
          <SliderField
            label="Description Lines"
            description="Set to 0 to hide the description."
            layout="below"
            value={settings.descriptionLines}
            min={0}
            max={8}
            step={1}
            showValue
            onChange={(descriptionLines) => update({ descriptionLines })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Dim Background"
            description="Add a subtle dark backdrop behind the expanded card."
            checked={settings.dimBackground}
            onChange={(dimBackground) => update({ dimBackground })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Show Play / Install Button"
            description="Show a quick Play or Install action inside the preview card."
            checked={settings.showActionButton}
            onChange={(showActionButton) => update({ showActionButton })}
          />
        </PanelSectionRow>

        {settings.showActionButton && (
          <PanelSectionRow>
            <DropdownItem
              label="Quick Action Button"
              description="Controller button to trigger Play / Install while preview is open."
              layout="below"
              childrenContainerWidth="max"
              rgOptions={ACTION_SHORTCUT_OPTIONS}
              selectedOption={settings.actionShortcut}
              onChange={(opt) =>
                update({ actionShortcut: opt.data as ActionShortcutMode })
              }
            />
          </PanelSectionRow>
        )}

        <PanelSectionRow>
          <ToggleField
            label="Show Deck & ProtonDB Badges"
            description="Display Steam Deck Verified/Playable and ProtonDB compatibility tiers."
            checked={settings.showCompatibilityBadges}
            onChange={(showCompatibilityBadges) =>
              update({ showCompatibilityBadges })
            }
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Show Metacritic Score"
            checked={settings.showMetacritic}
            onChange={(showMetacritic) => update({ showMetacritic })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Show Achievements"
            description="Display X / Y achievements and completion percentage bar for owned games."
            checked={settings.showAchievements}
            onChange={(showAchievements) => update({ showAchievements })}
          />
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title="Trailers">
        <PanelSectionRow>
          <ToggleField
            label="Auto-Play Trailer"
            description="Stream the game's Steam trailer inside the preview."
            checked={settings.autoPlayTrailer}
            onChange={(autoPlayTrailer) => update({ autoPlayTrailer })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Wait for Trailer Before Showing"
            description="Pre-buffer trailer and hold card until video is ready to avoid art-to-video flicker."
            checked={settings.waitForTrailerReady}
            disabled={!settings.autoPlayTrailer}
            onChange={(waitForTrailerReady) => update({ waitForTrailerReady })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Mute Trailer Audio"
            description="Keep previews silent by default when browsing your library."
            checked={settings.muteTrailer}
            disabled={!settings.autoPlayTrailer}
            onChange={(muteTrailer) => update({ muteTrailer })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <DropdownItem
            label="Trailer Mute Toggle Button"
            description="Controller button to toggle trailer audio while preview is visible."
            layout="below"
            childrenContainerWidth="max"
            disabled={!settings.autoPlayTrailer}
            rgOptions={MUTE_SHORTCUT_OPTIONS}
            selectedOption={settings.muteShortcut}
            onChange={(opt) =>
              update({ muteShortcut: opt.data as MuteShortcutMode })
            }
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Screenshot Slideshow Fallback"
            description="Cycle Steam screenshots when a game has no playable trailer."
            checked={settings.screenshotSlideshow}
            onChange={(screenshotSlideshow) => update({ screenshotSlideshow })}
          />
        </PanelSectionRow>

        {!settings.muteTrailer && settings.autoPlayTrailer && (
          <PanelSectionRow>
            <SliderField
              label="Trailer Volume"
              layout="below"
              value={Math.round(settings.trailerVolume * 100)}
              min={5}
              max={100}
              step={5}
              showValue
              valueSuffix="%"
              onChange={(pct) => update({ trailerVolume: pct / 100 })}
            />
          </PanelSectionRow>
        )}

        <PanelSectionRow>
          <SliderField
            label="Max Trailer Resolution"
            description="480p is recommended for fast startup on Steam Deck."
            layout="below"
            value={resIndex}
            min={0}
            max={RESOLUTION_OPTIONS.length - 1}
            step={1}
            notchCount={RESOLUTION_OPTIONS.length}
            notchLabels={RESOLUTION_NOTCHES}
            notchTicksVisible
            disabled={!settings.autoPlayTrailer}
            onChange={(idx) =>
              update({
                maxResolution: RESOLUTION_OPTIONS[idx] ?? 480,
              })
            }
          />
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title="Where & How">
        <PanelSectionRow>
          <ToggleField
            label="Show on Home Screen"
            checked={settings.showOnHome}
            onChange={(showOnHome) => update({ showOnHome })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Show in Library & Collections"
            checked={settings.showOnLibrary}
            onChange={(showOnLibrary) => update({ showOnLibrary })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Trigger on Mouse / Trackpad Hover"
            checked={settings.triggerOnPointerHover}
            onChange={(triggerOnPointerHover) =>
              update({ triggerOnPointerHover })
            }
          />
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title="Metadata Cache">
        <PanelSectionRow>
          <div style={{ fontSize: "12px", opacity: 0.8, padding: "4px 0" }}>
            {cacheStats
              ? `${cacheStats.entries} cached games (${formatBytes(cacheStats.sizeBytes)})`
              : "Loading cache stats..."}
          </div>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem
            layout="below"
            disabled={clearing}
            onClick={() => void handleClearCache()}
          >
            {clearing ? "Clearing Cache..." : "Clear Metadata Cache"}
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    </div>
  );
};
