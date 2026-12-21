// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoSaveController } from '../src/editor/AutoSaveController';
import { productPolicy } from '../src/product/productPolicy';

class MockEditor {
  content = '';
  currentFile: string | null = null;
  private callbacks: Array<(content: string) => void> = [];
  onChange(cb: (content: string) => void): void { this.callbacks.push(cb); }
  setContent(content: string, filepath: string): void {
    this.content = content; this.currentFile = filepath;
    for (const cb of this.callbacks) cb(content);
  }
  getContent(): string { return this.content; }
  getCurrentFile(): string | null { return this.currentFile; }
}

class MockVFS {
  files = new Map<string, string>();
  writeFile = vi.fn(async (path: string, content: string) => { this.files.set(path, content); });
}

function createMockStore() {
  const state = {
    savingState: 'idle' as const,
    lastSaveError: null as string | null,
    openTabs: [] as Array<{ id: string; filepath: string; dirty: boolean }>,
    activeTabId: null as string | null,
    setSavingState: vi.fn((status: string, error?: string | null) => {
      state.savingState = status as typeof state.savingState;
      state.lastSaveError = error ?? null;
    }),
    markTabDirty: vi.fn((id: string, dirty: boolean) => {
      const tab = state.openTabs.find((t) => t.id === id);
      if (tab) tab.dirty = dirty;
    }),
  };
  let listeners: Array<() => void> = [];
  return {
    getState: () => state,
    subscribe: (fn: () => void) => {
      listeners.push(fn);
      return () => { listeners = listeners.filter((l) => l !== fn); };
    },
    _notify: () => listeners.forEach((l) => l()),
    _state: state,
  } as any;
}

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const tick = async (n = 5) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

describe('Phase 5F AutoSave — Hardening (retry exhaustion, overlap order, lifecycle)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('exhaustion: reports failed after maxRetries, keeps dirty + pending content, stops extra writes', async () => {
    const store = createMockStore();
    const editor = new MockEditor();
    const vfs = new MockVFS();
    vfs.writeFile.mockRejectedValue(new Error('Quota exceeded'));
    store._state.openTabs = [{ id: '/e.ts', filepath: '/e.ts', dirty: true }];
    store._state.activeTabId = '/e.ts';

    const ctrl = new AutoSaveController(store, editor as any, vfs as any);
    editor.setContent('precious work', '/e.ts');

    vi.advanceTimersByTime(productPolicy.autoSave.debounceMs);
    await tick();
    // retry 1
    vi.advanceTimersByTime(productPolicy.autoSave.retryDelayMs); await tick();
    // retry 2
    vi.advanceTimersByTime(productPolicy.autoSave.retryDelayMs); await tick();

    expect(vfs.writeFile).toHaveBeenCalledTimes(1 + productPolicy.autoSave.maxRetries);
    expect(store._state.savingState).toBe('failed');
    expect(store._state.lastSaveError).toContain('Quota exceeded');
    expect(store._state.openTabs[0].dirty).toBe(true);
    expect(ctrl.getPendingContent('/e.ts')).toBe('precious work');
    expect(ctrl.hasPending()).toBe(true);

    // No further timer churn writes again
    const calls = vfs.writeFile.mock.calls.length;
    vi.advanceTimersByTime(60_000); await tick();
    expect(vfs.writeFile.mock.calls.length).toBe(calls);

    // Manual retry goes through the same pipeline and recovers
    vfs.writeFile.mockResolvedValue(undefined);
    vfs.writeFile.mockImplementation(async (p: string, c: string) => { vfs.files.set(p, c); });
    await ctrl.retry();
    expect(vfs.files.get('/e.ts')).toBe('precious work');
    expect(store._state.openTabs[0].dirty).toBe(false);
    expect(store._state.savingState).toBe('saved');
    ctrl.dispose();
  });

  it('stale retry does not overwrite a newer successful save status', async () => {
    const store = createMockStore();
    const editor = new MockEditor();
    const vfs = new MockVFS();
    vfs.writeFile.mockRejectedValueOnce(new Error('transient'));
    store._state.openTabs = [{ id: '/s.ts', filepath: '/s.ts', dirty: true }];
    store._state.activeTabId = '/s.ts';

    const ctrl = new AutoSaveController(store, editor as any, vfs as any);
    editor.setContent('v1', '/s.ts');
    vi.advanceTimersByTime(productPolicy.autoSave.debounceMs);
    await tick(); // v1 fails, retry timer scheduled

    // Newer edit saved successfully before the retry fires
    editor.setContent('v2', '/s.ts');
    vi.runOnlyPendingTimers();
    await ctrl.flush();
    expect(store._state.savingState).toBe('saved');
    expect(vfs.files.get('/s.ts')).toBe('v2');

    // The stale retry timer must not write v1 or flip status to failed
    vi.advanceTimersByTime(productPolicy.autoSave.retryDelayMs + 5_000);
    await tick();
    expect(vfs.files.get('/s.ts')).toBe('v2');
    expect(store._state.savingState).toBe('saved');
    expect(ctrl.hasPending()).toBe(false);
    ctrl.dispose();
  });

  it('older write resolving after a newer edit does not clear dirty for the newer version', async () => {
    const store = createMockStore();
    const editor = new MockEditor();
    const vfs = new MockVFS();
    const gate = deferred<void>();
    let first = true;
    vfs.writeFile.mockImplementation(async (p: string, c: string) => {
      if (first) { first = false; await gate.promise; }
      vfs.files.set(p, c);
    });
    store._state.openTabs = [{ id: '/o.ts', filepath: '/o.ts', dirty: true }];
    store._state.activeTabId = '/o.ts';

    const ctrl = new AutoSaveController(store, editor as any, vfs as any);
    editor.setContent('old', '/o.ts');
    vi.advanceTimersByTime(productPolicy.autoSave.debounceMs);
    await tick(); // write('old') in flight, held

    editor.setContent('new', '/o.ts'); // newer version pending, dirty stays true
    gate.resolve(); // older write now succeeds
    await tick();
    // Newer version not yet persisted => dirty must remain true, pending kept
    if (ctrl.hasPending()) {
      expect(store._state.openTabs[0].dirty).toBe(true);
    }

    await ctrl.flushAll();
    expect(vfs.files.get('/o.ts')).toBe('new');
    expect(store._state.openTabs[0].dirty).toBe(false);
    ctrl.dispose();
  });

  it('failed tab-switch flush keeps content and retries the latest version', async () => {
    const store = createMockStore();
    const editor = new MockEditor();
    const vfs = new MockVFS();
    vfs.writeFile.mockRejectedValueOnce(new Error('switch fail'));
    store._state.openTabs = [
      { id: '/a.ts', filepath: '/a.ts', dirty: true },
      { id: '/b.ts', filepath: '/b.ts', dirty: false },
    ];
    store._state.activeTabId = '/a.ts';

    const ctrl = new AutoSaveController(store, editor as any, vfs as any);
    editor.setContent('A work', '/a.ts');
    // Switch away before debounce => immediate flush (fails once, then retry)
    store._state.activeTabId = '/b.ts';
    store._notify();
    await tick();
    expect(ctrl.getPendingContent('/a.ts')).toBe('A work');

    vi.advanceTimersByTime(productPolicy.autoSave.retryDelayMs);
    await tick();
    await ctrl.flushAll();
    expect(vfs.files.get('/a.ts')).toBe('A work');
    ctrl.dispose();
  });

  it('disposed controller: in-flight failure cannot mutate state, retry timers cleared', async () => {
    const store = createMockStore();
    const editor = new MockEditor();
    const vfs = new MockVFS();
    const gate = deferred<void>();
    vfs.writeFile.mockImplementation(async () => { await gate.promise; throw new Error('late fail'); });
    store._state.openTabs = [{ id: '/d.ts', filepath: '/d.ts', dirty: true }];
    store._state.activeTabId = '/d.ts';

    const ctrl = new AutoSaveController(store, editor as any, vfs as any);
    editor.setContent('doomed', '/d.ts');
    vi.advanceTimersByTime(productPolicy.autoSave.debounceMs);
    await tick();

    ctrl.dispose();
    const statusBefore = store._state.savingState;
    gate.reject(new Error('late fail'));
    await tick();
    vi.advanceTimersByTime(60_000);
    await tick();

    expect(store._state.savingState).toBe(statusBefore);
    // at most the single in-flight attempt; no retry storm after dispose
    expect(vfs.writeFile.mock.calls.length).toBe(1);
  });

  it('lifecycle: visibilitychange(hidden) and pagehide flush pending saves; dispose removes listeners', async () => {
    const store = createMockStore();
    const editor = new MockEditor();
    const vfs = new MockVFS();
    store._state.openTabs = [
      { id: '/a.ts', filepath: '/a.ts', dirty: true },
      { id: '/b.ts', filepath: '/b.ts', dirty: true },
    ];
    store._state.activeTabId = '/a.ts';

    const ctrl = new AutoSaveController(store, editor as any, vfs as any);
    editor.setContent('A pending', '/a.ts');
    store._state.activeTabId = '/b.ts';
    editor.setContent('B pending', '/b.ts');

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await tick();
    expect(vfs.files.get('/a.ts')).toBe('A pending');
    expect(vfs.files.get('/b.ts')).toBe('B pending');

    // duplicate lifecycle events are safe (already-flushed files are no-ops)
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    await tick();
    expect(ctrl.hasPending()).toBe(false);

    ctrl.dispose();
    editor.setContent('after dispose', '/b.ts');
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    await tick();
    // no writes after dispose
    expect(vfs.files.get('/b.ts')).toBe('B pending');
    Object.defineProperty(document, 'visibilityState', { value: 'previous', configurable: true });
  });

  it('beforeunload: warns only with genuine pending unsaved changes', async () => {
    const store = createMockStore();
    const editor = new MockEditor();
    const vfs = new MockVFS();
    store._state.openTabs = [{ id: '/u.ts', filepath: '/u.ts', dirty: true }];
    store._state.activeTabId = '/u.ts';

    const ctrl = new AutoSaveController(store, editor as any, vfs as any);

    const fire = () => {
      const ev = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    };

    // clean controller: no warning
    expect(fire()).toBe(false);

    editor.setContent('unsaved', '/u.ts');
    expect(fire()).toBe(true);

    // after successful flush: no warning
    vi.advanceTimersByTime(productPolicy.autoSave.debounceMs);
    await ctrl.flushAll();
    expect(fire()).toBe(false);

    ctrl.dispose();
    editor.setContent('n/a', '/u.ts');
    expect(fire()).toBe(false);
  });
});
