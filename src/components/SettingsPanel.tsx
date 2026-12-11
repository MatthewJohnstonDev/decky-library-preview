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
  CacheStats,
  CardHeightMode,
  CardPositionMode,
  HltbDisplayMode,
  PluginSettings,
  ShortcutMode,
  TrailerResolution,
  TriggerMode,
} from "../types";
import { isDockedPosition, isSplitPosition } from "../utils/positioning";

const TRIGGER_MODE_OPTIONS: DropdownOption[] = [
  { data: "manual", label: "Press Shortcut Only (Recommended)" },
  { data: "hybrid", label: "Shortcut + Auto-Hover" },
  { data: "auto", label: "Auto-Hover Only" },
];

const SHORTCUT_OPTIONS: DropdownOption[] = [
  { data: "r3", label: "Right Stick Click (R3)" },
  { data: "l3", label: "Left Stick Click (L3)" },
  { data: "y", label: "Y Button" },
  { data: "none", label: "Disabled" },
];

const HEIGHT_MODE_OPTIONS: DropdownOption[] = [
  { data: "auto", label: "Auto" },
  { data: "manual", label: "Manual" },
];

const POSITION_OPTIONS: DropdownOption[] = [
  { data: "split_right", label: "Split-Screen Side Inspector (Right)" },
  { data: "dock_auto", label: "Docked Bar (Auto Top / Bottom)" },
  { data: "dock_bottom", label: "Docked Bar (Bottom)" },
  { data: "dock_top", label: "Docked Bar (Top)" },
  { data: "beside_card", label: "Beside Focused Card" },
  { data: "over_card", label: "Over Focused Card" },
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
  const [showDiagnostics, setShowDiagnostics] = useState(false);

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
  const isDocked = isDockedPosition(settings.cardPosition);
  const isSplit = isSplitPosition(settings.cardPosition);

  return (
    <div>
      <PanelSection title="General & Trigger">
        <PanelSectionRow>
          <ToggleField
            label="Enable Library Preview"
            description="Show store trailers and details while browsing your backlog."
            checked={settings.enabled}
            onChange={(enabled) => update({ enabled })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <DropdownItem
            label="Trigger Mode"
            description="Open previews on demand with a button, automatically on hover, or both."
            layout="below"
            childrenContainerWidth="max"
            rgOptions={TRIGGER_MODE_OPTIONS}
            selectedOption={settings.triggerMode}
            onChange={(opt) =>
              update({ triggerMode: opt.data as TriggerMode })
            }
          />
        </PanelSectionRow>

        {settings.triggerMode !== "auto" && (
          <PanelSectionRow>
            <DropdownItem
              label="Toggle Preview Button"
              description="Press to open instantly or close; stays open as you flick across games."
              layout="below"
              childrenContainerWidth="max"
              rgOptions={SHORTCUT_OPTIONS}
              selectedOption={settings.toggleShortcut}
              onChange={(opt) =>
                update({ toggleShortcut: opt.data as ShortcutMode })
              }
            />
          </PanelSectionRow>
        )}

        {settings.triggerMode !== "auto" &&
          settings.toggleShortcut !== "none" && (
            <PanelSectionRow>
              <ToggleField
                label="Show Preview Prompt in Footer"
                description="Show the preview shortcut in Steam's bottom bar when a game is focused."
                checked={settings.showTriggerPrompt}
                onChange={(showTriggerPrompt) => update({ showTriggerPrompt })}
              />
            </PanelSectionRow>
          )}

        {settings.triggerMode !== "manual" && (
          <PanelSectionRow>
            <SliderField
              label="Auto-Hover Delay"
              description="How long to hold focus on the first card before opening."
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
        )}

        <PanelSectionRow>
          <ButtonItem
            layout="below"
            onClick={() => previewController.triggerTestPreview()}
          >
            Test Preview Now
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title="Card Layout & Content">
        <PanelSectionRow>
          <DropdownItem
            label="Card Layout & Position"
            description="Split-Screen narrows Steam's Library to the left and docks a full-height inspector on the right with zero overlap."
            layout="below"
            childrenContainerWidth="max"
            rgOptions={POSITION_OPTIONS}
            selectedOption={settings.cardPosition}
            onChange={(opt) =>
              update({ cardPosition: opt.data as CardPositionMode })
            }
          />
        </PanelSectionRow>

        {isSplit ? (
          <PanelSectionRow>
            <SliderField
              label="Inspector Width"
              description="Width of the right-hand split inspector pane."
              layout="below"
              value={settings.splitWidth}
              min={280}
              max={560}
              step={20}
              showValue
              valueSuffix=" px"
              onChange={(splitWidth) => update({ splitWidth })}
            />
          </PanelSectionRow>
        ) : isDocked ? (
          <PanelSectionRow>
            <SliderField
              label="Docked Bar Width"
              layout="below"
              value={settings.dockWidth}
              min={560}
              max={1160}
              step={20}
              showValue
              valueSuffix=" px"
              onChange={(dockWidth) => update({ dockWidth })}
            />
          </PanelSectionRow>
        ) : (
          <>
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
          </>
        )}

        <PanelSectionRow>
          <DropdownItem
            label="HowLongToBeat Time"
            description="Show completion time estimates inside the preview."
            layout="below"
            childrenContainerWidth="max"
            rgOptions={HLTB_OPTIONS}
            selectedOption={settings.hltbDisplay}
            onChange={(opt) =>
              update({ hltbDisplay: opt.data as HltbDisplayMode })
            }
          />
        </PanelSectionRow>

        {isSplit ? (
          <PanelSectionRow>
            <ToggleField
              label="Show Description"
              description="Fills remaining inspector height and slowly auto-scrolls long descriptions."
              checked={settings.descriptionLines > 0}
              onChange={(show) => update({ descriptionLines: show ? 5 : 0 })}
            />
          </PanelSectionRow>
        ) : (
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
        )}

        <PanelSectionRow>
          <ToggleField
            label="Show Deck & ProtonDB Badges"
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
            label="Show Library Status"
            description="Show compact Installed / Disk Size and Playtime info inline."
            checked={settings.showLibraryStatus}
            onChange={(showLibraryStatus) => update({ showLibraryStatus })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Show Achievements"
            checked={settings.showAchievements}
            onChange={(showAchievements) => update({ showAchievements })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Show Steam Genre Tags"
            checked={settings.showGenres}
            onChange={(showGenres) => update({ showGenres })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Show Controller Hints"
            description="Show Mute, Next Media, and Close shortcuts in Steam's bottom bar (or card footer)."
            checked={settings.showControlHints}
            onChange={(showControlHints) => update({ showControlHints })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Dim Background"
            description="Add a subtle dark backdrop behind the preview."
            checked={settings.dimBackground}
            onChange={(dimBackground) => update({ dimBackground })}
          />
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title="Trailers & Media">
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
            label="Mute Trailer by Default"
            description="Start trailers silent; unmute live with your audio button."
            checked={settings.muteTrailer}
            disabled={!settings.autoPlayTrailer}
            onChange={(muteTrailer) => update({ muteTrailer })}
          />
        </PanelSectionRow>

        {settings.autoPlayTrailer && (
          <PanelSectionRow>
            <SliderField
              label="Trailer Volume"
              description="Audio volume used when unmuted."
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
          <DropdownItem
            label="Audio Mute Toggle Button"
            layout="below"
            childrenContainerWidth="max"
            disabled={!settings.autoPlayTrailer}
            rgOptions={SHORTCUT_OPTIONS}
            selectedOption={settings.muteShortcut}
            onChange={(opt) =>
              update({ muteShortcut: opt.data as ShortcutMode })
            }
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <DropdownItem
            label="Next Trailer / Screenshots Button"
            description="Skip past logo intros to additional trailers or the screenshot slideshow."
            layout="below"
            childrenContainerWidth="max"
            rgOptions={SHORTCUT_OPTIONS}
            selectedOption={settings.mediaCycleShortcut}
            onChange={(opt) =>
              update({ mediaCycleShortcut: opt.data as ShortcutMode })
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

        <PanelSectionRow>
          <ToggleField
            label="Wait for Trailer Before Showing"
            description="Hold the initial hover card until video decodes (off shows poster & info immediately)."
            checked={settings.waitForTrailerReady}
            disabled={!settings.autoPlayTrailer}
            onChange={(waitForTrailerReady) => update({ waitForTrailerReady })}
          />
        </PanelSectionRow>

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
            label="Show on Wishlist Browser"
            checked={settings.showOnWishlist}
            onChange={(showOnWishlist) => update({ showOnWishlist })}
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

      <PanelSection title="Cache & Diagnostics">
        <PanelSectionRow>
          <div style={{ fontSize: "12px", opacity: 0.8, padding: "4px 0" }}>
            {cacheStats
              ? `${cacheStats.entries} cached entries (${formatBytes(cacheStats.sizeBytes)})`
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

        <PanelSectionRow>
          <ButtonItem
            layout="below"
            onClick={() => setShowDiagnostics((v) => !v)}
          >
            {showDiagnostics ? "Hide Diagnostics" : "Show Diagnostics"}
          </ButtonItem>
        </PanelSectionRow>

        {showDiagnostics && (
          <PanelSectionRow>
            <div
              style={{
                fontSize: "11px",
                opacity: 0.82,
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
                <strong>Split Host:</strong> {diagnostics.splitHost}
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
        )}
      </PanelSection>
    </div>
  );
};
