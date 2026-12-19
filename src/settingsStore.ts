import { fetchSettings, updateSettings } from "./api";
import { DEFAULT_SETTINGS, type PluginSettings } from "./types";

type SaveWarning = "settings" | "hltb" | "shortcuts" | null;
type SettingsListener = (settings: PluginSettings, warning: SaveWarning) => void;
type SettingsPatch = Partial<PluginSettings>;

export interface SettingsRetryOptions {
  /** Wait before the first retry of a failed save. Each further failure doubles it. */
  baseMs: number;
  maxMs: number;
}

function sameSettings(a: PluginSettings, b: PluginSettings): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof PluginSettings>;
  for (const key of keys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

/**
 * The settings the UI shows. Requests to the backend run one at a time, so each reply covers every
 * earlier request. A save sends only the keys that changed, and changes made while it is in flight
 * go together in the next one. A reply therefore never undoes a newer change. A failed save is
 * retried on its own, with a growing delay, until the backend accepts it.
 */
export class SettingsStore {
  // As the backend last reported them.
  private confirmed: PluginSettings = { ...DEFAULT_SETTINGS };
  // Sent and waiting for a reply.
  private sending: SettingsPatch = {};
  // Changed since, and not sent yet.
  private queued: SettingsPatch = {};
  private current: PluginSettings = { ...DEFAULT_SETTINGS };
  private saveWarning: SaveWarning = null;
  private listeners: Set<SettingsListener> = new Set();
  private initialized = false;
  private generation = 0;
  private requests: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private settleWaiters = new Set<() => void>();
  private retryDelayMs = 0;

  private readonly retry: SettingsRetryOptions;

  constructor(retry: SettingsRetryOptions = { baseMs: 1000, maxMs: 30_000 }) {
    this.retry = retry;
  }

  getSnapshot(): PluginSettings {
    return this.current;
  }

  getSaveWarning(): SaveWarning {
    return this.saveWarning;
  }

  isPending(key: keyof PluginSettings): boolean {
    return !this.initialized || key in this.sending || key in this.queued;
  }

  subscribe(listener: SettingsListener): () => void {
    this.listeners.add(listener);
    listener(this.current, this.saveWarning);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private refresh(failed = this.saveWarning !== null): void {
    const next = { ...this.confirmed, ...this.sending, ...this.queued };
    let warning: SaveWarning = null;
    if (failed) {
      const pending = { ...this.sending, ...this.queued };
      if (pending.hltbDisplay === "off") warning = "hltb";
      else if (pending.hltbNonSteam === false) warning = "shortcuts";
      else warning = "settings";
    }
    if (warning === this.saveWarning && sameSettings(next, this.current)) return;
    this.saveWarning = warning;
    this.current = next;
    for (const listener of this.listeners) {
      listener(this.current, this.saveWarning);
    }
  }

  private accept(saved: PluginSettings, savedChanges = false): void {
    this.confirmed = { ...DEFAULT_SETTINGS, ...saved };
    this.initialized = true;
    this.refresh(!savedChanges && this.saveWarning !== null);
  }

  private enqueue(request: (generation: number) => Promise<void>): Promise<PluginSettings> {
    const generation = this.generation;
    const done = (this.requests ?? Promise.resolve()).then(() => {
      if (generation === this.generation) return request(generation);
    });
    const pending = done.catch(() => undefined);
    this.requests = pending;
    return pending.then(() => {
      if (pending === this.requests) this.requests = null;
      // A permission can be confirmed while a different change is still pending.
      if (generation === this.generation) this.releaseWaiters();
      return this.current;
    });
  }

  /** Load the saved settings. The defaults apply until then. */
  init(): Promise<PluginSettings> {
    if (this.initialized) {
      return Promise.resolve(this.current);
    }
    return this.enqueue(async generation => {
      if (this.initialized) return;
      try {
        const saved = await fetchSettings();
        if (generation === this.generation) this.accept(saved);
      } catch {
        // Keep the defaults while the backend is unavailable. The next call tries again.
      }
    });
  }

  /** Ignore late replies and drop unsent changes when the plugin unloads. */
  stop(): void {
    this.generation++;
    this.cancelRetry();
    this.retryDelayMs = 0;
    this.requests = null;
    this.releaseWaiters();
    this.sending = {};
    this.queued = {};
    this.current = this.confirmed;
    this.saveWarning = null;
    this.initialized = false;
  }

  /** A preview can stop waiting without cancelling the shared save or its retries. */
  whenSettled(signal?: AbortSignal, keys?: readonly (keyof PluginSettings)[]): Promise<void> {
    if (signal?.aborted) return Promise.resolve();
    if (!this.initialized) void this.init();
    const ready = () => (!this.requests && this.retryTimer === null) ||
      keys?.every(key => !this.isPending(key));
    if (ready()) return Promise.resolve();
    return new Promise<void>(resolve => {
      const finish = () => {
        this.settleWaiters.delete(check);
        signal?.removeEventListener("abort", finish);
        resolve();
      };
      const check = () => { if (ready()) finish(); };
      this.settleWaiters.add(check);
      signal?.addEventListener("abort", finish);
    });
  }

  private releaseWaiters(): void {
    for (const check of this.settleWaiters) check();
  }

  setPatch(patch: SettingsPatch): Promise<PluginSettings> {
    this.queued = { ...this.queued, ...patch };
    // Subscribers can start waiting as soon as they see the optimistic change.
    const saved = this.enqueue(generation => this.sendQueued(generation));
    this.refresh();
    return saved;
  }

  private cancelRetry(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private scheduleRetry(): void {
    if (this.retryTimer !== null || Object.keys(this.queued).length === 0) return;
    this.retryDelayMs = this.retryDelayMs
      ? Math.min(this.retryDelayMs * 2, this.retry.maxMs) : this.retry.baseMs;
    this.retryTimer = setTimeout(() => {
      void this.enqueue(generation => this.sendQueued(generation));
    }, this.retryDelayMs);
  }

  private async sendQueued(generation: number): Promise<void> {
    // A new change can send the pending patch before the retry timer fires.
    this.cancelRetry();
    // An earlier request may have sent this change along with others.
    if (Object.keys(this.queued).length === 0) return;
    this.sending = this.queued;
    this.queued = {};
    try {
      const saved = await updateSettings(this.sending);
      if (generation !== this.generation) return;
      this.sending = {};
      this.retryDelayMs = 0;
      this.accept(saved, true);
    } catch {
      if (generation !== this.generation) return;
      // Keep showing the change, and send it again soon, or sooner with the next change.
      this.queued = { ...this.sending, ...this.queued };
      this.sending = {};
      this.refresh(true);
      this.scheduleRetry();
    }
  }
}

export const settingsStore = new SettingsStore();
