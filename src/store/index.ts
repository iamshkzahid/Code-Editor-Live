/**
 * Code Editor Live V3.0 — Global State Store (Zustand)
 * Central state management with workspace persistence.
 */
import { createStore } from 'zustand/vanilla';
import type { ConfidenceSummary } from '../product/ConfidenceEngine';
import { productPolicy } from '../product/productPolicy';

// ── Types ──────────────────────────────────────────────

export interface TabState {
  id: string;
  filename: string;
  filepath: string;
  dirty: boolean;
  language: string;
}

export interface Diagnostic {
  id?: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  file?: string;
  line?: number;
  col?: number;
  source?: 'esbuild' | 'runtime' | 'build';
  code?: string;
  stack?: string;
  buildGeneration?: number;
}

export interface GitFileStatus {
  path: string;
  status: 'modified' | 'added' | 'deleted' | 'untracked';
}

export type SidebarView = 'explorer' | 'search';
export type PanelTab = 'console' | 'problems' | 'confidence' | 'replay';
export type BuildState = 'idle' | 'compiling' | 'ready' | 'error';
export type PreviewMode = 'current' | 'last_working' | 'none';
export type Viewport = 'desktop' | 'tablet' | 'mobile';

export interface ProjectInsight {
  category: 'bundle-growth' | 'build-time-growth';
  signature: string;
  message: string;
  context: string;
}
export interface MemoryEntry { path: string; openCount: number; lastOpenedAt: number; }
export interface CommandEntry { id: string; label: string; useCount: number; lastUsedAt: number; }
export interface TucEvent { name: string; time: number; }
export interface TucMeasurement { outcome: string; tucMs?: number; events: TucEvent[]; }
export interface TucSession { startTime: number; previewStateTime?: number; }
export interface MemoryState { version: number; files: MemoryEntry[]; commands: CommandEntry[]; }

export interface IDEStore {
  // ── Sidebar ──
  activeView: SidebarView;
  sidebarVisible: boolean;

  // ── Panel ──
  panelVisible: boolean;
  panelTab: PanelTab;

  // ── Layout ──
  sidebarWidth: number;
  panelHeight: number;
  panelHeightCustomized: boolean;
  editorPreviewRatio: number;

  // ── Editor ──
  openTabs: TabState[];
  activeTabId: string | null;
  lastClosedTab: string | null;

  // ── Build ──
  buildState: BuildState;
  buildStatusText: string;
  diagnostics: Diagnostic[];
  confidence: ConfidenceSummary | null;

  // ── Preview state (Phase 5A) ──
  previewMode: PreviewMode;

  // ── Git ──
  branch: string;
  changedFiles: GitFileStatus[];

  // ── Preview ──
  previewViewport: Viewport;

  // ── Console ──
  consoleLogs: ConsoleEntry[];

  // ── Auto-save (Phase 5F) ──
  savingState: 'idle' | 'saving' | 'saved' | 'failed';
  lastSaveError: string | null;

  // ── TUC ──
  tucSession: TucSession | null;
  tucMeasurements: TucMeasurement[];

  // ── Memory & Insights ──
  memory: MemoryState;
  projectInsight: ProjectInsight | null;
  dismissedInsight: ProjectInsight | null;

  // ── Actions ──
  setActiveView: (view: SidebarView) => void;
  toggleSidebar: () => void;
  togglePanel: () => void;
  setPanelTab: (tab: PanelTab) => void;
  setSidebarWidth: (w: number) => void;
  setPanelHeight: (h: number) => void;
  setEditorPreviewRatio: (r: number) => void;
  openTab: (tab: TabState) => void;
  closeTab: (id: string) => void;
  setActiveTab: (id: string) => void;
  markTabDirty: (id: string, dirty: boolean) => void;
  renameTabPath: (oldPath: string, newPath: string) => void;
  removeTabForPath: (path: string) => void;
  setBuildState: (s: BuildState) => void;
  setBuildStatusText: (text: string) => void;
  setDiagnostics: (d: Diagnostic[]) => void;
  setConfidence: (summary: ConfidenceSummary) => void;
  setPreviewMode: (mode: PreviewMode) => void;
  setBranch: (b: string) => void;
  setChangedFiles: (f: GitFileStatus[]) => void;
  setPreviewViewport: (v: Viewport) => void;
  addConsoleLog: (entry: ConsoleEntry) => void;
  clearConsole: () => void;
  saveWorkspace: () => void;
  restoreWorkspace: () => void;

  // Auto-save actions
  setSavingState: (state: 'idle' | 'saving' | 'saved' | 'failed', error?: string | null) => void;

  // TUC actions
  startTuc: () => void;
  completeTuc: (outcome: string) => void;
  cancelTuc: () => void;
  markTucPreviewState: () => void;

  // Memory & Insight actions
  setProjectInsight: (insight: ProjectInsight | null) => void;
  dismissProjectInsight: () => void;
  recordFileOpened: (path: string) => void;
  recordCommandUsed: (id: string, label: string) => void;
  resetMemory: () => void;
  setLastClosedTab: (path: string | null) => void;
}

export interface ConsoleEntry {
  id: string;
  severity: 'info' | 'warn' | 'error';
  message: string;
  timestamp: number;
  source?: string;
  line?: number;
}

// ── Persistence Keys ──

const WORKSPACE_KEY = 'cel-workspace-v3';

export const createEmptyMemory = (): MemoryState => ({ version: 1, files: [], commands: [] });
export const memoryExportPayload = (state: IDEStore) => ({
  version: state.memory.version,
  files: state.memory.files.map(({ path, openCount, lastOpenedAt }) => ({ path, openCount, lastOpenedAt })),
  commands: state.memory.commands.map(({ id, label, useCount, lastUsedAt }) => ({ id, label, useCount, lastUsedAt })),
  preferences: {
    sidebarWidth: state.sidebarWidth,
    panelHeight: state.panelHeight,
    editorPreviewRatio: state.editorPreviewRatio,
    previewViewport: state.previewViewport,
  },
  exportedAt: Date.now(),
});
export const memoryFileScore = (file: MemoryEntry, now: number) =>
  file.openCount * Math.pow(0.5, Math.max(0, now - file.lastOpenedAt) / productPolicy.memory.fileHalfLifeMs);
export const rankMemoryFiles = (paths: string[], memory: MemoryState, now = Date.now()) =>
  [...paths].sort((a, b) => {
    const scoreDifference = memoryFileScore(memory.files.find((file) => file.path === b) ?? { path: b, openCount: 0, lastOpenedAt: now }, now)
      - memoryFileScore(memory.files.find((file) => file.path === a) ?? { path: a, openCount: 0, lastOpenedAt: now }, now);
    return scoreDifference || a.localeCompare(b);
  });

export const GIT_UNAVAILABLE_MESSAGE = 'Git integration is currently unavailable while we improve its reliability.';

interface PersistedWorkspace {
  sidebarWidth: number;
  panelHeight: number;
  panelHeightCustomized?: boolean;
  editorPreviewRatio: number;
  sidebarVisible: boolean;
  panelVisible: boolean;
  activeView: SidebarView;
  panelTab: PanelTab;
  openTabs: TabState[];
  activeTabId: string | null;
  lastClosedTab: string | null;
  previewViewport: Viewport;
  memory: MemoryState;
}

// ── Store ──────────────────────────────────────────────

export const store = createStore<IDEStore>((set, get) => ({
  // Defaults
  activeView: 'explorer',
  sidebarVisible: true,
  // Product UX: start with the bottom panel open so Console/Problems are
  // discoverable on first use (Write → Preview → Understand → Recover).
  // Users can still collapse it; that choice persists via restoreWorkspace().
  panelVisible: true,
  panelTab: 'console',
  sidebarWidth: 260,
  panelHeight: 200,
  panelHeightCustomized: false,
  editorPreviewRatio: 0.6,
  openTabs: [],
  activeTabId: null,
  lastClosedTab: null,
  buildState: 'idle',
  buildStatusText: 'Ready',
  diagnostics: [],
  confidence: null,
  previewMode: 'none',
  branch: '',
  changedFiles: [],
  previewViewport: 'desktop',
  consoleLogs: [],
  savingState: 'idle',
  lastSaveError: null,
  tucSession: null,
  tucMeasurements: [],
  memory: createEmptyMemory(),
  projectInsight: null,
  dismissedInsight: null,

  // Actions
  setActiveView: (view) => {
    // A3/P0 defense-in-depth: only implemented views may activate.
    // (Type excludes 'git'/'ai'/'learn'; runtime guard covers stale/persisted callers.)
    if (view !== 'explorer' && view !== 'search') return;
    set({ activeView: view, sidebarVisible: true });
  },
  toggleSidebar: () => set((s) => ({ sidebarVisible: !s.sidebarVisible })),
  togglePanel: () => set((s) => ({ panelVisible: !s.panelVisible })),
  setPanelTab: (tab) => set({ panelTab: tab, panelVisible: true }),
  setSidebarWidth: (w) => set({ sidebarWidth: Math.max(180, Math.min(500, w)) }),
  setPanelHeight: (h) => set({ panelHeight: Math.max(100, Math.min(600, h)), panelHeightCustomized: true }),
  setEditorPreviewRatio: (r) => set({ editorPreviewRatio: Math.max(0.2, Math.min(0.8, r)) }),
  openTab: (tab) => set((s) => {
    const exists = s.openTabs.find((t) => t.id === tab.id);
    if (exists) return { activeTabId: tab.id };
    return { openTabs: [...s.openTabs, tab], activeTabId: tab.id };
  }),
  closeTab: (id) => set((s) => {
    const idx = s.openTabs.findIndex((t) => t.id === id);
    const newTabs = s.openTabs.filter((t) => t.id !== id);
    let newActive = s.activeTabId;
    if (s.activeTabId === id) {
      newActive = newTabs.length > 0
        ? newTabs[Math.min(idx, newTabs.length - 1)].id
        : null;
    }
    return { openTabs: newTabs, activeTabId: newActive, lastClosedTab: id };
  }),
  setActiveTab: (id) => set({ activeTabId: id }),
  markTabDirty: (id, dirty) => set((s) => ({
    openTabs: s.openTabs.map((t) => t.id === id ? { ...t, dirty } : t),
  })),
  renameTabPath: (oldPath, newPath) => set((s) => ({
    openTabs: s.openTabs.map((tab) => {
      if (tab.filepath !== oldPath) return tab;
      return {
        ...tab,
        id: newPath,
        filepath: newPath,
        filename: newPath.split('/').pop() ?? newPath,
      };
    }),
    activeTabId: s.activeTabId === oldPath ? newPath : s.activeTabId,
  })),
  removeTabForPath: (path) => set((s) => {
    const idx = s.openTabs.findIndex((tab) => tab.filepath === path);
    if (idx < 0) return s;
    const removed = s.openTabs[idx];
    const newTabs = s.openTabs.filter((tab) => tab.filepath !== path);
    let newActive = s.activeTabId;
    if (s.activeTabId === removed.id) {
      newActive = newTabs.length > 0
        ? newTabs[Math.min(idx, newTabs.length - 1)].id
        : null;
    }
    return { openTabs: newTabs, activeTabId: newActive };
  }),
  setBuildState: (s) => set({ buildState: s }),
  setBuildStatusText: (text) => set({ buildStatusText: text }),
  setDiagnostics: (d) => set({ diagnostics: d }),
  setConfidence: (summary) => set({ confidence: summary }),
  setPreviewMode: (mode) => set({ previewMode: mode }),
  setBranch: (b) => set({ branch: b }),
  setChangedFiles: (f) => set({ changedFiles: f }),
  setPreviewViewport: (v) => set({ previewViewport: v }),
  addConsoleLog: (entry) => set((s) => ({
    consoleLogs: [...s.consoleLogs.slice(-500), entry],
  })),
  clearConsole: () => set({ consoleLogs: [] }),
  setLastClosedTab: (path: string | null) => set((s) => ({ ...s, lastClosedTab: path })),
  saveWorkspace: () => {
    const s = get();
    const data: PersistedWorkspace = {
      sidebarWidth: s.sidebarWidth,
      panelHeight: s.panelHeight,
      panelHeightCustomized: s.panelHeightCustomized,
      editorPreviewRatio: s.editorPreviewRatio,
      sidebarVisible: s.sidebarVisible,
      panelVisible: s.panelVisible,
      activeView: s.activeView,
      panelTab: s.panelTab,
      openTabs: s.openTabs,
      activeTabId: s.activeTabId,
      lastClosedTab: s.lastClosedTab,
      previewViewport: s.previewViewport,
      memory: s.memory,
    };
    try {
      localStorage.setItem(WORKSPACE_KEY, JSON.stringify(data));
    } catch { /* quota exceeded — silent */ }
  },
  restoreWorkspace: () => {
    try {
      const raw = localStorage.getItem(WORKSPACE_KEY);
      if (!raw) return;
      const data: PersistedWorkspace = JSON.parse(raw);
      set({
        sidebarWidth: data.sidebarWidth ?? 260,
        panelHeight: data.panelHeight ?? 200,
        panelHeightCustomized: data.panelHeightCustomized ?? (data.panelHeight !== undefined && typeof data.panelHeight === 'number' && !isNaN(data.panelHeight)),
        editorPreviewRatio: data.editorPreviewRatio ?? 0.6,
        sidebarVisible: data.sidebarVisible ?? true,
        panelVisible: data.panelVisible ?? true,
        activeView: (data.activeView === 'explorer' || data.activeView === 'search') ? data.activeView : 'explorer',
        panelTab: (data.panelTab === 'console' || data.panelTab === 'problems' || data.panelTab === 'confidence' || data.panelTab === 'replay') ? data.panelTab : 'console',
        openTabs: data.openTabs ?? [],
        activeTabId: data.activeTabId ?? null,
        lastClosedTab: data.lastClosedTab ?? null,
        previewViewport: data.previewViewport ?? 'desktop',
        memory: data.memory ?? createEmptyMemory(),
      });
    } catch { /* corrupt data — silent */ }
  },
  setSavingState: (state, error = null) => set({ savingState: state, lastSaveError: error }),
  startTuc: () => set({ tucSession: { startTime: performance.now() } }),
  markTucPreviewState: () => set((s) => s.tucSession ? {
    tucSession: { ...s.tucSession, previewStateTime: performance.now() },
  } : s),
  completeTuc: (outcome) => set((s) => {
    const session = s.tucSession;
    if (!session) return s;
    const now = performance.now();
    const events: TucEvent[] = [
      { name: 'userActionStarted', time: 0 },
      { name: 'operationStarted', time: 10 },
    ];
    if (session.previewStateTime !== undefined) events.push({ name: 'previewStateChanged', time: session.previewStateTime - session.startTime });
    if (outcome !== 'error' && outcome !== 'cancelled') {
      events.push({ name: 'meaningfulContinuationAvailable', time: now - session.startTime });
      events.push({ name: 'userResumedMeaningfulWork', time: now - session.startTime });
    }
    const measurement: TucMeasurement = {
      outcome,
      ...(outcome === 'cancelled' ? {} : { tucMs: now - session.startTime }),
      events,
    };
    return { tucSession: null, tucMeasurements: [...s.tucMeasurements, measurement].slice(-productPolicy.tuc.maxSamples) };
  }),
  cancelTuc: () => get().completeTuc('cancelled'),
  setProjectInsight: (insight) => set({ projectInsight: insight }),
  dismissProjectInsight: () => set((s) => ({ dismissedInsight: s.projectInsight, projectInsight: null })),
  recordFileOpened: (path) => set((s) => {
    const files = s.memory.files.filter((file) => file.path !== path);
    const previous = s.memory.files.find((file) => file.path === path);
    files.push({ path, openCount: (previous?.openCount ?? 0) + 1, lastOpenedAt: Date.now() });
    return { memory: { ...s.memory, files: files.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, productPolicy.memory.maxFiles) } };
  }),
  recordCommandUsed: (id, label) => set((s) => {
    const commands = s.memory.commands.filter((command) => command.id !== id);
    const previous = s.memory.commands.find((command) => command.id === id);
    commands.push({ id, label, useCount: (previous?.useCount ?? 0) + 1, lastUsedAt: Date.now() });
    return { memory: { ...s.memory, commands: commands.sort((a, b) => b.lastUsedAt - a.lastUsedAt).slice(0, productPolicy.memory.maxCommands) } };
  }),
  resetMemory: () => set({ memory: createEmptyMemory() }),
}));

const PERSIST_DEBOUNCE_MS = 100;
let persistenceTimer: ReturnType<typeof setTimeout> | null = null;

function workspaceChanged(next: IDEStore, previous: IDEStore): boolean {
  return next.sidebarWidth !== previous.sidebarWidth ||
    next.panelHeight !== previous.panelHeight ||
    next.editorPreviewRatio !== previous.editorPreviewRatio ||
    next.sidebarVisible !== previous.sidebarVisible ||
    next.panelVisible !== previous.panelVisible ||
    next.activeView !== previous.activeView ||
    next.panelTab !== previous.panelTab ||
    next.openTabs !== previous.openTabs ||
    next.activeTabId !== previous.activeTabId ||
    next.previewViewport !== previous.previewViewport;
}

function scheduleWorkspacePersistence(): void {
  if (persistenceTimer) clearTimeout(persistenceTimer);
  persistenceTimer = setTimeout(() => {
    persistenceTimer = null;
    store.getState().saveWorkspace();
  }, PERSIST_DEBOUNCE_MS);
}

store.subscribe((next, previous) => {
  if (workspaceChanged(next, previous)) scheduleWorkspacePersistence();
});
