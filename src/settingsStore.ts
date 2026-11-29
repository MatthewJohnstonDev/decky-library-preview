import { fetchSettings, updateSettings } from "./api";
import { DEFAULT_SETTINGS, type PluginSettings } from "./types";

type SettingsListener = (settings: PluginSettings) => void;

class SettingsStore {
  private current: PluginSettings = { ...DEFAULT_SETTINGS };
  private listeners: Set<SettingsListener> = new Set();
  private initialized = false;

  getSnapshot(): PluginSettings {
    return this.current;
  }

  subscribe(listener: SettingsListener): () => void {
    this.listeners.add(listener);
    listener(this.current);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.current);
    }
  }

  async init(): Promise<PluginSettings> {
    if (this.initialized) {
      return this.current;
    }
    try {
      const loaded = await fetchSettings();
      this.current = { ...DEFAULT_SETTINGS, ...loaded };
      this.initialized = true;
      this.emit();
    } catch {
      // Keep default settings if backend is temporarily unavailable
    }
    return this.current;
  }

  async setPatch(patch: Partial<PluginSettings>): Promise<PluginSettings> {
    const optimistic: PluginSettings = { ...this.current, ...patch };
    this.current = optimistic;
    this.emit();
    try {
      const saved = await updateSettings(optimistic);
      this.current = { ...DEFAULT_SETTINGS, ...saved };
      this.emit();
    } catch {
      // Retain optimistic state in UI even if disk write failed
    }
    return this.current;
  }
}

export const settingsStore = new SettingsStore();
