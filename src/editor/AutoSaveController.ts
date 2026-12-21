/**
 * Code Editor Live V3.0 — AutoSave Controller (Phase 5F Slice A)
 * Reliable auto-save with debounce, retry, and out-of-order protection.
 * Supports multiple concurrent pending saves across different files.
 * Integrates with existing EditorController, TabController, and VFS.
 */
import { productPolicy } from '../product/productPolicy';
import type { IDEStore } from '../store/index';
import type { EditorController } from '../editor/EditorController';
import type { VFSController } from '../vfs/VFSController';

type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed';

interface PendingSave {
  filepath: string;
  content: string;
  version: number;
  retries: number;
  debounceTimer: ReturnType<typeof setTimeout> | null;
}

export class AutoSaveController {
  private store: { getState: () => IDEStore; subscribe: (fn: () => void) => () => void };
  private editor: EditorController;
  private vfs: VFSController;

  // Per-file pending saves - fixes loss when switching between files
  private pendingByFile: Map<string, PendingSave> = new Map();
  // Track the active file's pending save for status reporting
  private activeFilePending: string | null = null;
  
  // Global version counter for ordering
  private saveVersion = 0;
  // Track last successfully saved version per file
  private lastSavedVersionByFile: Map<string, number> = new Map();
  
  private saveInProgress: boolean = false;
  private inFlightByFile: Map<string, Promise<void>> = new Map();
  private pendingSaveUnsubscribe: (() => void) | null = null;
  private editorChangeUnsubscribe: (() => void) | null = null;
  private retryTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  
  private statusListeners: Array<(status: SaveStatus, error?: string) => void> = [];
  private disposed: boolean = false;
  private lifecycleAttached = false;

  private readonly onVisibilityChange = (): void => {
    if (this.disposed) return;
    if (document.visibilityState === 'hidden') void this.flushAll();
  };

  private readonly onPageHide = (): void => {
    if (this.disposed) return;
    void this.flushAll();
  };

  private readonly onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (this.disposed) return;
    if (this.hasPending()) {
      event.preventDefault();
      event.returnValue = '';
    }
  };

  constructor(
    store: { getState: () => IDEStore; subscribe: (fn: () => void) => () => void },
    editor: EditorController,
    vfs: VFSController
  ) {
    this.store = store;
    this.editor = editor;
    this.vfs = vfs;

    // Listen for editor changes - retain unsubscribe function
    this.editorChangeUnsubscribe = this.editor.onChange((content) => this.onEditorChange(content));

    // Flush on tab switch - retain unsubscribe function
    this.pendingSaveUnsubscribe = this.store.subscribe(() => this.onStoreChange());

    // Best-effort persistence on hide/close. Primary safety stays with the
    // 2s debounce during normal editing; these only initiate writes sooner.
    // (Browsers may not finish async work during termination — no durability
    // guarantee is claimed here.)
    if (typeof document !== 'undefined' && typeof window !== 'undefined' && !this.lifecycleAttached) {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
      window.addEventListener('pagehide', this.onPageHide);
      window.addEventListener('beforeunload', this.onBeforeUnload);
      this.lifecycleAttached = true;
    }
  }

  /**
   * Called when editor content changes.
   * Debounces the save per file, resetting the timer on each keystroke.
   */
  private onEditorChange(content: string): void {
    if (this.disposed) return;
    
    const filepath = this.editor.getCurrentFile();
    if (!filepath) return;

    this.saveVersion++;
    this.activeFilePending = filepath;
    
    // Get or create pending save for this file
    let pending = this.pendingByFile.get(filepath);
    const lastSaved = this.lastSavedVersionByFile.get(filepath) ?? 0;
    
    // Only create new pending if content changed
    if (!pending || pending.content !== content) {
      // A newer edit supersedes any scheduled retry for the older version:
      // cancel it so a stale callback can never re-write or flip status.
      const staleRetry = this.retryTimers.get(filepath);
      if (staleRetry) {
        clearTimeout(staleRetry);
        this.retryTimers.delete(filepath);
      }
      // Clear existing debounce timer for this file
      if (pending?.debounceTimer) {
        clearTimeout(pending.debounceTimer);
      }
      
      pending = {
        filepath,
        content,
        version: this.saveVersion,
        retries: 0,
        debounceTimer: null,
      };
      this.pendingByFile.set(filepath, pending);
    }

    // Reset debounce timer for this file
    pending.debounceTimer = setTimeout(() => {
      if (this.disposed) return;
      pending.debounceTimer = null;
      this.executeSaveForFile(filepath);
    }, productPolicy.autoSave.debounceMs);

    this.setStatus('idle');
  }

  /**
   * Called when store changes (e.g., tab switched).
   * Flush pending save if switching away from a dirty tab.
   */
  private onStoreChange(): void {
    if (this.disposed) return;
    
    const state = this.store.getState();
    const activeTabId = state.activeTabId;

    // Flush pending saves for files that are no longer active
    for (const [filepath, pending] of this.pendingByFile) {
      if (filepath !== activeTabId && pending.debounceTimer) {
        // Clear debounce and flush immediately
        clearTimeout(pending.debounceTimer);
        pending.debounceTimer = null;
        this.executeSaveForFile(filepath);
      }
    }
  }

  /**
   * Execute a save for a specific file with out-of-order protection.
   * Only the latest version's save completes; older saves are discarded.
   */
  private async executeSaveForFile(filepath: string): Promise<void> {
    if (this.disposed) return;
    
    const pending = this.pendingByFile.get(filepath);
    if (!pending) return;

    const lastSaved = this.lastSavedVersionByFile.get(filepath) ?? 0;

    // Skip if already saved this version
    if (pending.version <= lastSaved) {
      this.pendingByFile.delete(filepath);
      if (this.activeFilePending === filepath) {
        this.setStatus('saved');
      }
      return;
    }

    // Serialize saves per file; independent files must not block each other.
    const inFlight = this.inFlightByFile.get(filepath);
    if (inFlight) {
      await inFlight;
      if (this.pendingByFile.has(filepath) && !this.disposed) {
        await this.executeSaveForFile(filepath);
      }
      return;
    }

    if (this.activeFilePending === filepath) {
      this.setStatus('saving');
    }

    const capturedVersion = pending.version;
    const writePromise = (async () => {
      try {
        await this.vfs.writeFile(pending.filepath, pending.content);

        const currentPending = this.pendingByFile.get(filepath);
        const isLatestForFile = !currentPending || currentPending.version === capturedVersion;
        if (capturedVersion > lastSaved) this.lastSavedVersionByFile.set(filepath, capturedVersion);

        if (isLatestForFile) {
          this.pendingByFile.delete(filepath);
          const state = this.store.getState();
          const tab = state.openTabs.find((t) => t.filepath === pending.filepath);
          if (tab?.dirty) state.markTabDirty(tab.id, false);
          if (this.activeFilePending === filepath) this.setStatus('saved');
        }
      } catch (error) {
        const currentPending = this.pendingByFile.get(filepath);
        if (!currentPending || currentPending.version !== capturedVersion) return;
        if (currentPending.retries < productPolicy.autoSave.maxRetries) {
          currentPending.retries++;
          const existingTimer = this.retryTimers.get(filepath);
          if (existingTimer) clearTimeout(existingTimer);
          const timer = setTimeout(() => {
            this.retryTimers.delete(filepath);
            if (!this.disposed) void this.executeSaveForFile(filepath);
          }, productPolicy.autoSave.retryDelayMs);
          this.retryTimers.set(filepath, timer);
        } else if (this.activeFilePending === filepath) {
          this.setStatus('failed', error instanceof Error ? error.message : 'Save failed');
        }
      }
    })();
    this.inFlightByFile.set(filepath, writePromise);
    try {
      await writePromise;
    } finally {
      if (this.inFlightByFile.get(filepath) === writePromise) this.inFlightByFile.delete(filepath);
    }

    const latest = this.pendingByFile.get(filepath);
    if (!this.disposed && latest && latest.version !== capturedVersion && !this.retryTimers.has(filepath)) {
      await this.executeSaveForFile(filepath);
    }
  }

  /**
   * Force immediate save for current file (used for Cmd+S).
   */
  async flush(): Promise<void> {
    if (this.disposed) return;
    const filepath = this.editor.getCurrentFile();
    if (!filepath) return;
    const pending = this.pendingByFile.get(filepath);
    if (pending?.debounceTimer) {
      clearTimeout(pending.debounceTimer);
      pending.debounceTimer = null;
    }
    await this.executeSaveForFile(filepath);
    const inFlight = this.inFlightByFile.get(filepath);
    if (inFlight) await inFlight;
  }

  /**
   * Flush all pending saves (used for window unload).
   */
  async flushAll(): Promise<void> {
    if (this.disposed) return;
    const files = Array.from(this.pendingByFile.keys());
    for (const filepath of files) {
      const pending = this.pendingByFile.get(filepath);
      if (pending?.debounceTimer) {
        clearTimeout(pending.debounceTimer);
        pending.debounceTimer = null;
      }
      void this.executeSaveForFile(filepath);
    }
    await Promise.all(Array.from(this.inFlightByFile.values()));
    for (const filepath of files) {
      if (!this.disposed && this.pendingByFile.has(filepath)) {
        await this.executeSaveForFile(filepath);
      }
    }
  }

  /**
   * Retry a failed save for the current file.
   */
  async retry(): Promise<void> {
    if (this.disposed) return;
    
    const filepath = this.editor.getCurrentFile();
    if (!filepath) return;

    const pending = this.pendingByFile.get(filepath);
    if (pending) {
      pending.retries = 0;
      // Clear any scheduled retry
      const timer = this.retryTimers.get(filepath);
      if (timer) {
        clearTimeout(timer);
        this.retryTimers.delete(filepath);
      }
      await this.executeSaveForFile(filepath);
    }
  }

  /**
   * Get current save status for the active file.
   */
  getStatus(): SaveStatus {
    const state = this.store.getState();
    return state.savingState;
  }

  /**
   * Get pending content for a specific file (for recovery).
   */
  getPendingContent(filepath: string): string | null {
    return this.pendingByFile.get(filepath)?.content ?? null;
  }

  /**
   * Check if there are pending unsaved changes.
   */
  hasPending(): boolean {
    return this.pendingByFile.size > 0;
  }

  /**
   * Register a status change listener.
   */
  onStatusChange(callback: (status: SaveStatus, error?: string) => void): () => void {
    this.statusListeners.push(callback);
    return () => {
      const idx = this.statusListeners.indexOf(callback);
      if (idx >= 0) this.statusListeners.splice(idx, 1);
    };
  }

  private setStatus(status: SaveStatus, error?: string): void {
    if (this.disposed) return;
    this.store.getState().setSavingState(status, error);
    for (const cb of this.statusListeners) {
      try { cb(status, error); } catch { /* silent */ }
    }
  }

  /**
   * Lifecycle cleanup - removes subscriptions, clears timers, handles in-flight writes.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.lifecycleAttached && typeof document !== 'undefined' && typeof window !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      window.removeEventListener('pagehide', this.onPageHide);
      window.removeEventListener('beforeunload', this.onBeforeUnload);
      this.lifecycleAttached = false;
    }

    // Clear all debounce timers
    for (const [_, pending] of this.pendingByFile) {
      if (pending.debounceTimer) {
        clearTimeout(pending.debounceTimer);
      }
    }
    this.pendingByFile.clear();

    // Clear all retry timers
    for (const [_, timer] of this.retryTimers) {
      clearTimeout(timer);
    }
    this.retryTimers.clear();

    // Remove editor subscription
    this.editorChangeUnsubscribe?.();
    this.editorChangeUnsubscribe = null;

    // Remove store subscription
    if (this.pendingSaveUnsubscribe) {
      this.pendingSaveUnsubscribe();
      this.pendingSaveUnsubscribe = null;
    }

    // Clear status listeners
    this.statusListeners = [];
  }
}
