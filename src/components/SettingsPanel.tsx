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
import {
  getShortcutLabel,
  MEDIA_KEY,
  MUTE_KEY,
  PREVIEW_KEY,
} from "../utils/reviewHelpers";
import {
  AUTO_WIDTH_MAX_LIMIT,
  AUTO_WIDTH_MAX_PERCENT,
  AUTO_WIDTH_MIN_PERCENT,
  resolveSplitWidth,
  SPLIT_MIN_WIDTH,
} from "../utils/positioning";
import {
  mediaShortcut,
  resolveBindingChange,
  type BindingField,
} from "../utils/media";
import { clearPreviewCache, fetchCacheStats, startPreload, stopPreload } from "../api";
import { diagnosticsStore, type DiagnosticsSnapshot } from "../diagnosticsStore";
import { previewController } from "../previewController";
import { settingsStore } from "../settingsStore";
import type {
  CacheStats,
  HltbDisplayMode,
  PlaybackMode,
  PluginSettings,
  PreloadStatus,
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
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatPreloadStatus(progress: PreloadStatus): string {
  const counts = `${progress.processed}/${progress.total}`;
  const failedSuffix =
    progress.failed > 0 ? ` · ${progress.failed} unavailable` : "";
  switch (progress.state) {
    case "running":
      return `Preloading · ${counts} games${failedSuffix}`;
    case "finished":
      return `Preload finished · ${counts} games${failedSuffix}`;
    case "stopped":
      return `Preloading stopped (${counts}). Resume to check the remaining games.`;
    case "offline":
      return `Preloading paused while offline (${counts}). Reconnect and resume.`;
    case "rate_limited":
      return `Steam is limiting requests (${counts}). Resume in a few minutes.`;
    case "error":
      return `Preloading interrupted (${counts}). Resume to check the remaining games.`;
    default:
      return "";
  }
}

function actionableDiagnosticStatus(
  settings: PluginSettings,
  diagnostics: DiagnosticsSnapshot
): string {
  const toggleLabel = getShortcutLabel(settings.toggleShortcut) ?? "R3";
  if (!settings.enabled) {
    return "Library Preview is turned off. Enable it above to use Preview.";
  }
  if (!diagnostics.spConnected) {
    return "Waiting for Steam Gaming Mode to finish loading.";
  }
  if (!diagnostics.routeAllowed) {
    return "Open Home or Library to preview a game.";
  }
  if (diagnostics.lastError) {
    return "Preview hit an error. Check the error line below.";
  }
  return `Ready. Focus a game on Home or in Library and press ${toggleLabel}.`;
}

export const SettingsPanel: React.FC = () => {
  const [settings, setSettings] = useState<PluginSettings>(() =>
    settingsStore.getSnapshot()
  );
  const [saveWarning, setSaveWarning] = useState(() => settingsStore.getSaveWarning());
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [statsError, setStatsError] = useState(false);
  const [notice, setNotice] = useState("");
  const [testNotice, setTestNotice] = useState("");
  const [remapNotice, setRemapNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [diagnostics, setDiagnostics] = useState(() =>
    diagnosticsStore.getSnapshot()
  );
  const [viewportWidth, setViewportWidth] = useState(
    () => previewController.getState().viewport.width
  );

  const refreshStats = async () => {
    setStatsError(false);
    try {
      const ids = installedGameIds();
      const stats = await fetchCacheStats(ids);
      setCacheStats(stats);
      diagnosticsStore.update({
        backendStatus: `ok (${stats.savedGames ?? stats.entries} saved)`,
      });
    } catch (err) {
      setStatsError(true);
      diagnosticsStore.update({ backendStatus: `err: ${String(err)}` });
    }
  };

  useEffect(() => {
    const unsub = settingsStore.subscribe((next, warning) => {
      setSettings(next);
      setSaveWarning(warning);
    });
    const unsubController = previewController.subscribe((overlay) => {
      setViewportWidth(overlay.viewport.width);
    });
    void settingsStore.init();
    void refreshStats();
    return () => {
      unsub();
      unsubController();
    };
  }, []);

  useEffect(() => {
    if (showDiagnostics) return diagnosticsStore.subscribe(setDiagnostics);
  }, [showDiagnostics]);

  const progress = cacheStats?.preload;
  const running = progress?.state === "running";
  const canResume = Boolean(
    progress &&
    (progress.state === "stopped" ||
      progress.state === "offline" ||
      progress.state === "rate_limited" ||
      progress.state === "error")
  );

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => void refreshStats(), 1500);
    return () => window.clearInterval(id);
  }, [running]);

  const handlePreload = async () => {
    setBusy(true);
    setNotice("");
    setConfirmClear(false);
    try {
      if (running) {
        await stopPreload();
      } else {
        const ids = installedGameIds();
        if (!ids.length) setNotice("No installed Steam games found.");
        else if (window.navigator.onLine === false) {
          setNotice("Connect to the internet to preload games.");
        } else if (!(await startPreload(ids))) {
          setNotice("Couldn’t start preloading.");
        }
      }
      await refreshStats();
    } catch {
      setNotice("Couldn’t update preload. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const update = (patch: Partial<PluginSettings>) => {
    void settingsStore.setPatch(patch);
  };

  const updateBinding = (field: BindingField, nextValue: ShortcutMode) => {
    const { patch, message } = resolveBindingChange(settings, field, nextValue);
    setRemapNotice(message ?? "");
    if (Object.keys(patch).length > 0) {
      update(patch);
    }
  };

  const handleTestPreview = () => {
    setTestNotice("");
    const immediate = previewController.triggerTestPreview((feedback) => {
      if (feedback) setTestNotice(feedback);
    });
    if (immediate) setTestNotice(immediate);
  };

  const handleConfirmClearCache = async () => {
    setNotice("");
    setClearing(true);
    setConfirmClear(false);
    try {
      previewController.clearMemoryCache();
      if (!(await clearPreviewCache())) throw new Error("Clear failed");
      previewController.clearMemoryCache();
      await refreshStats();
      setNotice("Saved previews cleared.");
    } catch {
      setNotice("Couldn’t clear saved previews.");
    } finally {
      setClearing(false);
    }
  };

  const resIndex = Math.max(
    0,
    RESOLUTION_OPTIONS.indexOf(settings.maxResolution)
  );
  const toggleButtonLabel = getShortcutLabel(settings.toggleShortcut) ?? "R3";
  const effectiveMedia = mediaShortcut(settings);
  const effectiveMute: ShortcutMode =
    settings.muteShortcut === settings.toggleShortcut ||
    settings.muteShortcut === effectiveMedia
      ? "none"
      : settings.muteShortcut;
  const liveSplitPx = resolveSplitWidth(settings, viewportWidth);

  const installedTotal = cacheStats?.installedTotal ?? 0;
  const installedSaved = cacheStats?.installedSaved ?? 0;
  const installedHeaders = cacheStats?.installedHeaders ?? 0;
  const savedGames = cacheStats?.savedGames ?? cacheStats?.entries ?? 0;

  return (
    <div>
      {/* 1. Preview */}
      <PanelSection title="Preview">
        <PanelSectionRow>
          <div style={{ fontSize: "12.5px", color: "#c4d2e0", lineHeight: 1.4, padding: "2px 0" }}>
            Focus a game on Home or in Library and press <strong>{toggleButtonLabel}</strong>.
          </div>
        </PanelSectionRow>

        {saveWarning && (
          <PanelSectionRow>
            <div role="alert" style={{ color: "#ffcf70", fontSize: "12.5px" }}>
              Couldn’t save settings. Retrying automatically. Restarting Decky may undo your changes.
            </div>
          </PanelSectionRow>
        )}

        <PanelSectionRow>
          <ToggleField
            label="Enable Library Preview"
            description="Open a live side preview with trailers and store details beside your library."
            checked={settings.enabled}
            onChange={(enabled) => update({ enabled })}
          />
        </PanelSectionRow>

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
          <ButtonItem
            layout="below"
            description="Opens for 6 seconds on the focused game in Home or Library. Browsing or pressing a control keeps it open."
            onClick={handleTestPreview}
          >
            Test Preview Now
          </ButtonItem>
        </PanelSectionRow>

        {testNotice && (
          <PanelSectionRow>
            <div role="status" style={{ fontSize: "12.5px", color: "#ffcf70" }}>
              {testNotice}
            </div>
          </PanelSectionRow>
        )}

        <PanelSectionRow>
          <ToggleField
            label="Auto Width"
            description="Size Preview as a percentage of the screen. Turn off for a fixed pixel width."
            checked={settings.autoWidth}
            onChange={(autoWidth) => update({ autoWidth })}
          />
        </PanelSectionRow>

        {settings.autoWidth ? (
          <>
            <PanelSectionRow>
              <SliderField
                label="Preview Width"
                description={`${settings.autoWidthPercent}% · ${liveSplitPx} px on this display.`}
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
                description="Cap the preview width on larger displays."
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
              label="Fixed Width"
              description={`${liveSplitPx} px on this display.`}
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
      </PanelSection>

      {/* 2. Playback */}
      <PanelSection title="Playback">
        <PanelSectionRow>
          <DropdownItem
            label="Playback Mode"
            description={
              settings.reduceMotion && settings.playbackMode === "automatic"
                ? "Effective mode: On demand (Reduce Motion pauses automatic playback)."
                : settings.reduceMotion && settings.playbackMode === "screenshots"
                  ? "Screenshots stay still while Reduce Motion is on."
                  : "On demand keeps artwork still until you press your Media shortcut."
            }
            layout="below"
            childrenContainerWidth="max"
            rgOptions={[
              { data: "automatic", label: "Automatic" },
              { data: "on_demand", label: "On demand" },
              { data: "screenshots", label: "Screenshots only" },
            ]}
            selectedOption={settings.playbackMode}
            onChange={(opt) => update({ playbackMode: opt.data as PlaybackMode })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Reduce Motion"
            description="Keep text and screenshots still and start trailers only on request."
            checked={settings.reduceMotion}
            onChange={(reduceMotion) => update({ reduceMotion })}
          />
        </PanelSectionRow>

        {settings.playbackMode !== "screenshots" && (
          <>
            <PanelSectionRow>
              <ToggleField
                label="Start Trailers Muted"
                description="Begin playback silently until you unmute."
                checked={settings.muteTrailer}
                onChange={(muteTrailer) => update({ muteTrailer })}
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

            <PanelSectionRow>
              <ToggleField
                label="Show Screenshots When No Trailer"
                description="Use screenshots when a game has no playable trailer."
                checked={settings.screenshotSlideshow}
                onChange={(screenshotSlideshow) => update({ screenshotSlideshow })}
              />
            </PanelSectionRow>
          </>
        )}
      </PanelSection>

      {/* 3. Details (matches card reading order) */}
      <PanelSection title="Details">
        <PanelSectionRow>
          <ToggleField
            label="Show Steam Genre Tags"
            checked={settings.showGenres}
            onChange={(showGenres) => update({ showGenres })}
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
            label="Show Description"
            description="Show the store summary below the ratings."
            checked={settings.showDescription}
            onChange={(showDescription) => update({ showDescription })}
          />
        </PanelSectionRow>

        {!settings.reduceMotion && settings.showDescription && (
          <PanelSectionRow>
            <DropdownItem
              label="Details Auto-Scroll"
              description="When a description overflows, it pauses for 4 seconds before scrolling. Use Right Stick or Page Up/Down anytime."
              layout="below"
              childrenContainerWidth="max"
              rgOptions={[
                { data: 0, label: "Off" },
                { data: 10, label: "Slow" },
                { data: 18, label: "Normal" },
                { data: 26, label: "Fast" },
              ]}
              selectedOption={settings.descriptionSpeed}
              onChange={(opt) => update({ descriptionSpeed: opt.data })}
            />
          </PanelSectionRow>
        )}

        <PanelSectionRow>
          <DropdownItem
            label="HowLongToBeat Time"
            description="Show completion time estimates inside Preview."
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
            <div role="status" style={{ color: "#ffcf70", fontSize: "12.5px" }}>
              {saveWarning === "hltb" ? "HowLongToBeat is off" : "Shortcut name lookups are off"} for this
              session only. Wait for this warning to clear before restarting Decky.
            </div>
          </PanelSectionRow>
        )}
      </PanelSection>

      {/* 4. Controls */}
      <PanelSection title="Controls">
        {remapNotice && (
          <PanelSectionRow>
            <div role="status" style={{ fontSize: "12.5px", color: "#8ed4ff" }}>
              {remapNotice}
            </div>
          </PanelSectionRow>
        )}

        <PanelSectionRow>
          <DropdownItem
            label="Preview Shortcut"
            description={`Open or close Preview on a focused game (keyboard: ${PREVIEW_KEY}).`}
            layout="below"
            childrenContainerWidth="max"
            rgOptions={TOGGLE_SHORTCUT_OPTIONS}
            selectedOption={settings.toggleShortcut}
            onChange={(opt) =>
              updateBinding("toggleShortcut", opt.data as ShortcutMode)
            }
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <DropdownItem
            label="Media Shortcut"
            description={
              effectiveMedia === "none"
                ? `Disabled (keyboard ${MEDIA_KEY} is also off).`
                : `Play trailers or advance to the next trailer or screenshot (keyboard: ${MEDIA_KEY}).`
            }
            layout="below"
            childrenContainerWidth="max"
            rgOptions={OPTIONAL_SHORTCUT_OPTIONS.filter(
              (opt) =>
                opt.data !== "none" ||
                (settings.playbackMode !== "on_demand" && !settings.reduceMotion)
            )}
            selectedOption={effectiveMedia}
            onChange={(opt) =>
              updateBinding("mediaCycleShortcut", opt.data as ShortcutMode)
            }
          />
        </PanelSectionRow>

        {settings.playbackMode !== "screenshots" && (
          <PanelSectionRow>
            <DropdownItem
              label="Mute Shortcut"
              description={
                effectiveMute === "none"
                  ? `Disabled (keyboard ${MUTE_KEY} is also off). Clicking the video audio badge still works.`
                  : `Mute or unmute a playing trailer (keyboard: ${MUTE_KEY}).`
              }
              layout="below"
              childrenContainerWidth="max"
              rgOptions={OPTIONAL_SHORTCUT_OPTIONS}
              selectedOption={effectiveMute}
              onChange={(opt) =>
                updateBinding("muteShortcut", opt.data as ShortcutMode)
              }
            />
          </PanelSectionRow>
        )}

        <PanelSectionRow>
          <ToggleField
            label="Show Preview Prompt"
            description="Show the Preview shortcut in Steam's bottom bar when a game is focused."
            checked={settings.showTriggerPrompt}
            onChange={(showTriggerPrompt) => update({ showTriggerPrompt })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Show Controls While Open"
            description="Show Mute, Media, and Close controls while Preview is open."
            checked={settings.showControlHints}
            onChange={(showControlHints) => update({ showControlHints })}
          />
        </PanelSectionRow>
      </PanelSection>

      {/* 5. Offline & Help */}
      <PanelSection title="Offline & Help">
        <PanelSectionRow>
          {statsError ? (
            <div style={{ fontSize: "12.5px", color: "#ffcf70", padding: "4px 0" }}>
              Couldn’t load offline cache status.
            </div>
          ) : cacheStats ? (
            <div style={{ fontSize: "12.5px", lineHeight: 1.45, padding: "4px 0" }}>
              <div>
                <strong>
                  {installedTotal > 0
                    ? `${installedSaved} of ${installedTotal} installed Steam games have saved details`
                    : `${savedGames} Steam games have saved details`}
                </strong>
              </div>
              <div style={{ opacity: 0.85 }}>
                Artwork saved for {installedTotal > 0 ? installedHeaders : cacheStats.headers} games ·{" "}
                {formatBytes(cacheStats.sizeBytes)} of {settings.cacheLimitMB} MB used
              </div>
              <div style={{ opacity: 0.72, marginTop: "2px" }}>
                Trailers and screenshots require an internet connection.
              </div>
            </div>
          ) : (
            <div style={{ fontSize: "12.5px", opacity: 0.8, padding: "4px 0" }}>
              Checking saved games…
            </div>
          )}
        </PanelSectionRow>

        {statsError && (
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => void refreshStats()}>
              Retry Status Check
            </ButtonItem>
          </PanelSectionRow>
        )}

        <PanelSectionRow>
          <ButtonItem
            layout="below"
            description={
              canResume
                ? "Already-saved games are checked quickly. Trailers and screenshots stay online."
                : "Save details and header artwork for installed Steam games for airplane mode."
            }
            disabled={busy || clearing}
            onClick={() => void handlePreload()}
          >
            {running
              ? "Stop Preloading"
              : canResume
                ? "Resume Preload"
                : "Preload Installed Games"}
          </ButtonItem>
        </PanelSectionRow>

        {progress && progress.state !== "idle" && (
          <PanelSectionRow>
            <div role="status" style={{ fontSize: "12.5px", lineHeight: 1.4 }}>
              {formatPreloadStatus(progress)}
            </div>
          </PanelSectionRow>
        )}

        {notice && (
          <PanelSectionRow>
            <div role="status" style={{ fontSize: "12.5px", color: "#8ed4ff" }}>
              {notice}
            </div>
          </PanelSectionRow>
        )}

        <PanelSectionRow>
          <DropdownItem
            label="Storage Limit"
            description="Older artwork is removed first when space runs out."
            layout="below"
            childrenContainerWidth="max"
            rgOptions={[32, 64, 128, 256, 512].map((data) => ({
              data,
              label: `${data} MB`,
            }))}
            selectedOption={settings.cacheLimitMB}
            onChange={(opt) =>
              void settingsStore.setPatch({ cacheLimitMB: opt.data }).then(refreshStats)
            }
          />
        </PanelSectionRow>

        {confirmClear ? (
          <>
            <PanelSectionRow>
              <div role="alert" style={{ fontSize: "12.5px", color: "#ffcf70", lineHeight: 1.4 }}>
                Clear saved previews? You’ll need an internet connection to download them again.
              </div>
            </PanelSectionRow>
            <PanelSectionRow>
              <ButtonItem layout="below" onClick={() => setConfirmClear(false)}>
                Cancel
              </ButtonItem>
            </PanelSectionRow>
            <PanelSectionRow>
              <ButtonItem
                layout="below"
                disabled={clearing}
                onClick={() => void handleConfirmClearCache()}
              >
                {clearing ? "Clearing Saved Previews…" : "Clear Saved Previews"}
              </ButtonItem>
            </PanelSectionRow>
          </>
        ) : (
          <PanelSectionRow>
            <ButtonItem
              layout="below"
              disabled={clearing || busy || running}
              onClick={() => setConfirmClear(true)}
            >
              {clearing ? "Clearing Saved Previews…" : "Clear Offline Cache"}
            </ButtonItem>
          </PanelSectionRow>
        )}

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
                fontSize: "12.5px",
                color: "#dce6f2",
                lineHeight: 1.45,
                padding: "4px 0",
                wordBreak: "break-word",
              }}
            >
              <div style={{ marginBottom: "6px", fontWeight: 600 }}>
                {actionableDiagnosticStatus(settings, diagnostics)}
              </div>
              <div style={{ opacity: 0.85 }}>
                <strong>SP Window:</strong>{" "}
                {diagnostics.spConnected
                  ? `Connected (${diagnostics.windowTitle || "SP"})`
                  : "Waiting…"}
              </div>
              <div style={{ opacity: 0.85 }}>
                <strong>Renderer:</strong> {diagnostics.renderMode} ·{" "}
                <strong>Backend:</strong> {diagnostics.backendStatus}
              </div>
              <div style={{ opacity: 0.85 }}>
                <strong>Route:</strong> {diagnostics.route || "(none)"} (
                {diagnostics.routeAllowed ? "Allowed" : "Blocked"})
              </div>
              <div style={{ opacity: 0.85 }}>
                <strong>Focused:</strong> {diagnostics.focusedSummary}
              </div>
              <div style={{ opacity: 0.85 }}>
                <strong>Split Host:</strong> {diagnostics.splitHost}
              </div>
              <div style={{ opacity: 0.85 }}>
                <strong>State:</strong>{" "}
                {diagnostics.lastAppId
                  ? `${diagnostics.lastTitle || "App"} #${diagnostics.lastAppId} · `
                  : ""}
                {diagnostics.lastState}
              </div>
              {diagnostics.lastError && (
                <div role="alert" style={{ color: "#ff9c8f", marginTop: "4px", fontWeight: 600 }}>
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
