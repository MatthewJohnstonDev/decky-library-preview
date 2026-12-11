export interface DiagnosticsSnapshot {
  hostMounted: boolean;
  renderMode: "global" | "fallback" | "none";
  backendStatus: string;
  spConnected: boolean;
  windowTitle: string;
  route: string;
  routeAllowed: boolean;
  sideMenuOpen: boolean;
  focusedSummary: string;
  splitHost: string;
  lastAppId: number | null;
  lastTitle: string | null;
  lastState: string;
  lastError: string | null;
  updatedAt: number;
}

type DiagnosticsListener = (snapshot: DiagnosticsSnapshot) => void;

const INITIAL_SNAPSHOT: DiagnosticsSnapshot = {
  hostMounted: false,
  renderMode: "none",
  backendStatus: "checking",
  spConnected: false,
  windowTitle: "",
  route: "",
  routeAllowed: true,
  sideMenuOpen: false,
  focusedSummary: "none",
  splitHost: "none",
  lastAppId: null,
  lastTitle: null,
  lastState: "initializing",
  lastError: null,
  updatedAt: Date.now(),
};

class DiagnosticsStore {
  private snapshot: DiagnosticsSnapshot = { ...INITIAL_SNAPSHOT };
  private listeners: Set<DiagnosticsListener> = new Set();

  getSnapshot(): DiagnosticsSnapshot {
    return this.snapshot;
  }

  subscribe(listener: DiagnosticsListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  update(patch: Partial<DiagnosticsSnapshot>): void {
    const next: DiagnosticsSnapshot = {
      ...this.snapshot,
      ...patch,
      updatedAt: Date.now(),
    };
    const changed =
      next.hostMounted !== this.snapshot.hostMounted ||
      next.renderMode !== this.snapshot.renderMode ||
      next.backendStatus !== this.snapshot.backendStatus ||
      next.spConnected !== this.snapshot.spConnected ||
      next.windowTitle !== this.snapshot.windowTitle ||
      next.route !== this.snapshot.route ||
      next.routeAllowed !== this.snapshot.routeAllowed ||
      next.sideMenuOpen !== this.snapshot.sideMenuOpen ||
      next.focusedSummary !== this.snapshot.focusedSummary ||
      next.splitHost !== this.snapshot.splitHost ||
      next.lastAppId !== this.snapshot.lastAppId ||
      next.lastTitle !== this.snapshot.lastTitle ||
      next.lastState !== this.snapshot.lastState ||
      next.lastError !== this.snapshot.lastError;

    if (!changed) return;
    this.snapshot = next;
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }
}

export const diagnosticsStore = new DiagnosticsStore();
