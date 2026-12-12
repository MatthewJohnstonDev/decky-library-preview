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

  get observing(): boolean {
    return this.listeners.size > 0;
  }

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
    const keys = Object.keys(patch) as (keyof DiagnosticsSnapshot)[];
    if (!keys.some((key) => patch[key] !== this.snapshot[key])) return;
    this.snapshot = { ...this.snapshot, ...patch, updatedAt: Date.now() };
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }
}

export const diagnosticsStore = new DiagnosticsStore();
