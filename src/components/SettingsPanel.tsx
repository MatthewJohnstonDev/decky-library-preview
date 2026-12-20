import React, { useEffect, useState } from "react";
import {
  ButtonItem,
  DropdownItem,
  PanelSection,
  PanelSectionRow,
  SliderField,
  ToggleField,
} from "@decky/ui";
import { installedGameIds } from "../utils/steamClient";
import { MEDIA_KEY, MUTE_KEY, PREVIEW_KEY } from "../utils/reviewHelpers";
import { AUTO_WIDTH_MIN_PERCENT, AUTO_WIDTH_MAX_PERCENT, AUTO_WIDTH_MAX_LIMIT, SPLIT_MIN_WIDTH } from "../utils/positioning";
import { mediaShortcut } from "../utils/media";
import { clearPreviewCache, fetchCacheStats, startPreload, stopPreload } from "../api";
import { diagnosticsStore } from "../diagnosticsStore";
import { previewController } from "../previewController";
import { settingsStore } from "../settingsStore";
import type {
  CacheStats,
  HltbDisplayMode,
  MuteShortcutMode,
  PlaybackMode,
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
  const [saveWarning, setSaveWarning] = useState(() => settingsStore.getSaveWarning());
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [diagnostics, setDiagnostics] = useState(() =>
    diagnosticsStore.getSnapshot()
  );

  const refreshStats = async () => {
    try {
      const stats = await fetchCacheStats();
      setCacheStats(stats);
      diagnosticsStore.update({ backendStatus: `ok (${stats.entries} cached)` });
    } catch (err) {
      diagnosticsStore.update({ backendStatus: `err: ${String(err)}` });
    }
  };

  useEffect(() => {
    const unsub = settingsStore.subscribe((next, warning) => {
      setSettings(next);
      setSaveWarning(warning);
    });
    void settingsStore.init();
    void refreshStats();
    return () => {
      unsub();
    };
  }, []);

  useEffect(() => {
    if (showDiagnostics) return diagnosticsStore.subscribe(setDiagnostics);
  }, [showDiagnostics]);

  const progress = cacheStats?.preload;
  const running = progress?.state === "running";
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => void refreshStats(), 1500);
    return () => window.clearInterval(id);
  }, [running]);

  const handlePreload = async () => {
    setBusy(true);
    setNotice("");
    try {
      if (running) {
        await stopPreload();
      } else {
        const ids = installedGameIds();
        if (!ids.length) setNotice("No installed Steam games found.");
        else if (window.navigator.onLine === false) setNotice("Connect to the internet to preload games.");
        else if (!await startPreload(ids)) setNotice("Couldn’t start the preload.");
      }
      await refreshStats();
    } catch {
      setNotice("Couldn’t update the preload. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const update = (patch: Partial<PluginSettings>) => {
    void settingsStore.setPatch(patch);
  };

  const handleClearCache = async () => {
    setNotice("");
    setClearing(true);
    try {
      previewController.clearMemoryCache();
      if (!await clearPreviewCache()) throw new Error("Clear failed");
      previewController.clearMemoryCache();
      await refreshStats();
    } catch {
      setNotice("Couldn’t clear the offline cache.");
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
        {saveWarning && (
          <PanelSectionRow>
            <div role="alert" style={{ color: "#ffcf70" }}>
              Couldn’t save settings. Retrying automatically. Restarting Decky may undo your changes.
            </div>
          </PanelSectionRow>
        )}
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
            description={`On a game card, press this button or ${PREVIEW_KEY} on a keyboard to open or close the inspector.`}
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
          <ToggleField
            label="Auto Width"
            description="Size the inspector as a percentage of the screen. Turn off to restore your fixed width."
            checked={settings.autoWidth}
            onChange={(autoWidth) => update({ autoWidth })}
          />
        </PanelSectionRow>

        {settings.autoWidth ? (
          <>
            <PanelSectionRow>
              <SliderField
                label="Screen Width Percentage"
                description="Set how much of the screen the inspector uses."
                layout="below"
                value={settings.autoWidthPercent}
                min={AUTO_WIDTH_MIN_PERCENT}
                max={AUTO_WIDTH_MAX_PERCENT}
                step={1}
                showValue
                valueSuffix="%"
                onChange={(autoWidthPercent) => update({ autoWidthPercent })}
              />
            </PanelSectionRow>
            <PanelSectionRow>
              <SliderField
                label="Maximum Width"
                description="Limit the inspector width on larger displays."
                layout="below"
                value={settings.autoWidthMax}
                min={SPLIT_MIN_WIDTH}
                max={AUTO_WIDTH_MAX_LIMIT}
                step={20}
                showValue
                editableValue
                validValues="range"
                valueSuffix=" px"
                onChange={(autoWidthMax) => update({ autoWidthMax: Math.round(autoWidthMax) })}
              />
            </PanelSectionRow>
          </>
        ) : (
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

        {settings.hltbDisplay !== "off" && (
          <PanelSectionRow>
            <ToggleField
              label="Look Up Non-Steam Games"
              description="Send each shortcut's library name to HowLongToBeat. Matched Heroic games use the Steam title when available."
              checked={settings.hltbNonSteam}
              onChange={(hltbNonSteam) => update({ hltbNonSteam })}
            />
          </PanelSectionRow>
        )}

        {(saveWarning === "hltb" || saveWarning === "shortcuts") && (
          <PanelSectionRow>
            <div role="status" style={{ color: "#ffcf70" }}>
              {saveWarning === "hltb" ? "HowLongToBeat is off" : "Shortcut name lookups are off"} for this
              session only. Wait for this warning to clear before restarting Decky.
            </div>
          </PanelSectionRow>
        )}

        <PanelSectionRow>
          <ToggleField
            label="Show Description"
            description="Use the space below the game details for its store summary."
            checked={settings.showDescription}
            onChange={(showDescription) => update({ showDescription })}
          />
        </PanelSectionRow>

        {!settings.reduceMotion && (
          <PanelSectionRow>
            <DropdownItem
              label="Details Auto-Scroll"
              description="When details overflow, they pause for four seconds before scrolling together."
              layout="below"
              childrenContainerWidth="max"
              rgOptions={[
                { data: 0, label: "Off" }, { data: 10, label: "Slow" },
                { data: 18, label: "Normal" }, { data: 26, label: "Fast" },
              ]}
              selectedOption={settings.descriptionSpeed}
              onChange={opt => update({ descriptionSpeed: opt.data })}
            />
          </PanelSectionRow>
        )}
        <PanelSectionRow>
          <ToggleField
            label="Reduce Motion"
            description="Keep text and screenshots still and start trailers only on request."
            checked={settings.reduceMotion}
            onChange={reduceMotion => update({ reduceMotion })}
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
            label="Show Recent Reviews"
            description="Compare the last 30 days with all Steam reviews."
            checked={settings.showRecentReviews}
            onChange={(showRecentReviews) => update({ showRecentReviews })}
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
            label="Show Steam Genre Tags"
            checked={settings.showGenres}
            onChange={(showGenres) => update({ showGenres })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Show Shortcut Hints"
            description="Show Mute, Next Media, and Close shortcuts in Steam's bottom bar."
            checked={settings.showControlHints}
            onChange={(showControlHints) => update({ showControlHints })}
          />
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title="Trailers & Media">
        <PanelSectionRow>
          <DropdownItem
            label="Playback Mode"
            description={settings.reduceMotion
              ? "Reduce Motion pauses automatic playback."
              : "On demand shows artwork until you press the media button."}
            layout="below"
            childrenContainerWidth="max"
            rgOptions={[
              { data: "automatic", label: "Automatic" },
              { data: "on_demand", label: "On demand" },
              { data: "screenshots", label: "Screenshots only" },
            ]}
            selectedOption={settings.playbackMode}
            onChange={opt => update({ playbackMode: opt.data as PlaybackMode })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <DropdownItem
            label="Media Button"
            description={`Press this button or ${MEDIA_KEY} on a keyboard to play a trailer or advance to the next trailer or screenshot.`}
            layout="below"
            childrenContainerWidth="max"
            rgOptions={OPTIONAL_SHORTCUT_OPTIONS.filter(opt =>
              opt.data !== settings.toggleShortcut &&
              (opt.data !== "none" || (settings.playbackMode !== "on_demand" && !settings.reduceMotion))
            )}
            selectedOption={mediaShortcut(settings)}
            onChange={opt => update({ mediaCycleShortcut: opt.data as ShortcutMode })}
          />
        </PanelSectionRow>

        {settings.playbackMode !== "screenshots" && (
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
                description={`Press this button or ${MUTE_KEY} on a keyboard to mute or unmute a trailer.`}
                layout="below"
                childrenContainerWidth="max"
                rgOptions={OPTIONAL_SHORTCUT_OPTIONS.filter(opt => opt.data === "none" ||
                  (opt.data !== settings.toggleShortcut && opt.data !== mediaShortcut(settings)))}
                selectedOption={settings.muteShortcut === settings.toggleShortcut ||
                  settings.muteShortcut === mediaShortcut(settings) ? "none" : settings.muteShortcut}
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

        {settings.playbackMode !== "screenshots" && <PanelSectionRow>
          <ToggleField
            label="Show Screenshots When No Trailer"
            description="Use screenshots in place of missing trailers."
            checked={settings.screenshotSlideshow}
            onChange={(screenshotSlideshow) => update({ screenshotSlideshow })}
          />
        </PanelSectionRow>}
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

      </PanelSection>

      <PanelSection title="Offline Library">
        <PanelSectionRow>
          <DropdownItem
            label="Cache Limit"
            description="Older artwork is removed first when space runs out."
            layout="below"
            childrenContainerWidth="max"
            rgOptions={[32, 64, 128, 256, 512].map(data => ({ data, label: `${data} MB` }))}
            selectedOption={settings.cacheLimitMB}
            onChange={opt => void settingsStore.setPatch({ cacheLimitMB: opt.data }).then(refreshStats)}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            description="Save details and header artwork for installed Steam games. Videos and screenshots stay online."
            disabled={busy || clearing}
            onClick={() => void handlePreload()}
          >
            {running ? "Stop Preloading" : "Preload Installed Games"}
          </ButtonItem>
        </PanelSectionRow>
        {progress && progress.state !== "idle" && (
          <PanelSectionRow>
            <div style={{ fontSize: "12px" }}>
              {({ running: "Preloading", stopped: "Stopped", finished: "Finished",
                rate_limited: "Steam rate limit reached", error: "Interrupted" })[progress.state]}
              {" · "}{progress.processed}/{progress.total} games
              {progress.failed > 0 && ` · ${progress.failed} incomplete`}
            </div>
          </PanelSectionRow>
        )}
        {notice && <PanelSectionRow><div role="status">{notice}</div></PanelSectionRow>}
        <PanelSectionRow>
          <div style={{ fontSize: "12px", opacity: 0.8, padding: "4px 0" }}>
            {cacheStats
              ? `${cacheStats.entries} records · ${cacheStats.headers} headers (${formatBytes(cacheStats.sizeBytes)})`
              : "Loading cache stats..."}
          </div>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem
            layout="below"
            disabled={clearing || busy || running}
            onClick={() => void handleClearCache()}
          >
            {clearing ? "Clearing Cache..." : "Clear Offline Cache"}
          </ButtonItem>
        </PanelSectionRow>

      </PanelSection>

      <PanelSection title="Diagnostics">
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
