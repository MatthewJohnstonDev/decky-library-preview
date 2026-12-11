import React, { useEffect, useState } from "react";
import {
  ButtonItem,
  DropdownItem,
  PanelSection,
  PanelSectionRow,
  SliderField,
  ToggleField,
} from "@decky/ui";
import { clearPreviewCache, fetchCacheStats } from "../api";
import { diagnosticsStore } from "../diagnosticsStore";
import { previewController } from "../previewController";
import { settingsStore } from "../settingsStore";
import type {
  CacheStats,
  HltbDisplayMode,
  MuteShortcutMode,
  PluginSettings,
  ShortcutMode,
  ToggleShortcutMode,
  TrailerResolution,
} from "../types";

const RESOLUTION_OPTIONS: TrailerResolution[] = [360, 480, 720, 1080];

const TOGGLE_SHORTCUT_OPTIONS: Array<{ data: ToggleShortcutMode; label: string }> = [
  { data: "r3", label: "Right Stick Click (R3)" },
  { data: "l3", label: "Left Stick Click (L3)" },
  { data: "y", label: "Y Button" },
];

const OPTIONAL_SHORTCUT_OPTIONS: Array<{ data: ShortcutMode; label: string }> = [
  { data: "y", label: "Y Button" },
  { data: "l3", label: "Left Stick Click (L3)" },
  { data: "r3", label: "Right Stick Click (R3)" },
  { data: "none", label: "Disabled" },
];

const HLTB_OPTIONS: Array<{ data: HltbDisplayMode; label: string }> = [
  { data: "main", label: "Main Story" },
  { data: "main_extra", label: "Main + Extras" },
  { data: "completionist", label: "Completionist (100%)" },
  { data: "all", label: "All 3 Times" },
  { data: "off", label: "Off" },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SettingsPanel: React.FC = () => {
  const [settings, setSettings] = useState<PluginSettings>(() =>
    settingsStore.getSnapshot()
  );
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [clearing, setClearing] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [diagnostics, setDiagnostics] = useState(() =>
    diagnosticsStore.getSnapshot()
  );

  const refreshStats = async () => {
    try {
      const stats = await fetchCacheStats();
      setCacheStats(stats);
    } catch {
      // Ignore stats error when backend is restarting
    }
  };

  useEffect(() => {
    const unsub = settingsStore.subscribe(setSettings);
    const unsubDiag = diagnosticsStore.subscribe(setDiagnostics);
    void settingsStore.init();
    void refreshStats();
    return () => {
      unsub();
      unsubDiag();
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
      <PanelSection title="Split-Screen Inspector">
        <PanelSectionRow>
          <ToggleField
            label="Enable Library Preview"
            description="Open a live side inspector with store trailers and details beside your library."
            checked={settings.enabled}
            onChange={(enabled) => update({ enabled })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <DropdownItem
            label="Toggle Inspector Button"
            description="Press on any game card to open or close the split-screen inspector."
            layout="below"
            childrenContainerWidth="max"
            rgOptions={TOGGLE_SHORTCUT_OPTIONS}
            selectedOption={settings.toggleShortcut}
            onChange={(opt) =>
              update({ toggleShortcut: opt.data as ToggleShortcutMode })
            }
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Show Preview Prompt in Footer"
            description="Show the preview shortcut in Steam's bottom bar when a game is focused."
            checked={settings.showTriggerPrompt}
            onChange={(showTriggerPrompt) => update({ showTriggerPrompt })}
          />
        </PanelSectionRow>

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

        <PanelSectionRow>
          <ButtonItem
            layout="below"
            onClick={() => previewController.triggerTestPreview()}
          >
            Test Preview Now
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title="Displayed Details">
        <PanelSectionRow>
          <DropdownItem
            label="HowLongToBeat Time"
            description="Show completion time estimates inside the inspector."
            layout="below"
            childrenContainerWidth="max"
            rgOptions={HLTB_OPTIONS}
            selectedOption={settings.hltbDisplay}
            onChange={(opt) =>
              update({ hltbDisplay: opt.data as HltbDisplayMode })
            }
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Show Description"
            description="Fills remaining inspector height and slowly auto-scrolls long descriptions."
            checked={settings.showDescription}
            onChange={(showDescription) => update({ showDescription })}
          />
        </PanelSectionRow>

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
            description="Show Mute, Next Media, and Close shortcuts in Steam's bottom bar."
            checked={settings.showControlHints}
            onChange={(showControlHints) => update({ showControlHints })}
          />
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title="Trailers & Media">
        <PanelSectionRow>
          <ToggleField
            label="Auto-Play Trailer"
            description="Stream the game's Steam trailer inside the inspector."
            checked={settings.autoPlayTrailer}
            onChange={(autoPlayTrailer) => update({ autoPlayTrailer })}
          />
        </PanelSectionRow>

        {settings.autoPlayTrailer && (
          <>
            <PanelSectionRow>
              <ToggleField
                label="Start Trailers Muted"
                description="Begin playback silently until you toggle audio."
                checked={settings.muteTrailer}
                onChange={(muteTrailer) => update({ muteTrailer })}
              />
            </PanelSectionRow>

            <PanelSectionRow>
              <DropdownItem
                label="Mute Toggle Button"
                description="Press while the inspector is open to mute or unmute audio."
                layout="below"
                childrenContainerWidth="max"
                rgOptions={OPTIONAL_SHORTCUT_OPTIONS}
                selectedOption={settings.muteShortcut}
                onChange={(opt) =>
                  update({ muteShortcut: opt.data as MuteShortcutMode })
                }
              />
            </PanelSectionRow>

            <PanelSectionRow>
              <SliderField
                label="Trailer Volume"
                description="Volume used when audio is unmuted."
                layout="below"
                value={Math.round(settings.trailerVolume * 100)}
                min={0}
                max={100}
                step={5}
                showValue
                valueSuffix="%"
                onChange={(pct) => update({ trailerVolume: pct / 100 })}
              />
            </PanelSectionRow>

            <PanelSectionRow>
              <DropdownItem
                label="Next Media Button"
                description="Cycle to the next Steam trailer or screenshots while open."
                layout="below"
                childrenContainerWidth="max"
                rgOptions={OPTIONAL_SHORTCUT_OPTIONS}
                selectedOption={settings.mediaCycleShortcut}
                onChange={(opt) =>
                  update({ mediaCycleShortcut: opt.data as ShortcutMode })
                }
              />
            </PanelSectionRow>

            <PanelSectionRow>
              <SliderField
                label="Max Trailer Quality"
                layout="below"
                value={resIndex}
                min={0}
                max={RESOLUTION_OPTIONS.length - 1}
                step={1}
                notchCount={RESOLUTION_OPTIONS.length}
                notchLabels={RESOLUTION_OPTIONS.map((res, idx) => ({
                  notchIndex: idx,
                  label: `${res}p`,
                  value: idx,
                }))}
                onChange={(idx) =>
                  update({
                    maxResolution: RESOLUTION_OPTIONS[idx] ?? 480,
                  })
                }
              />
            </PanelSectionRow>
          </>
        )}

        <PanelSectionRow>
          <ToggleField
            label="Cycle Screenshots When No Trailer"
            description="Smoothly crossfade Store screenshots for games without trailers."
            checked={settings.screenshotSlideshow}
            onChange={(screenshotSlideshow) => update({ screenshotSlideshow })}
          />
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title="Pages">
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
