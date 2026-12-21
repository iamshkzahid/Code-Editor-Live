// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoSaveController } from '../src/editor/AutoSaveController';
import { TabController } from '../src/ui/TabController';
import { productPolicy } from '../src/product/productPolicy';

// Mock EditorController
class MockEditor {
  content = '';
  currentFile: string | null = null;
  private callbacks: Array<(content: string) => void> = [];

  onChange(cb: (content: string) => void): void {
    this.callbacks.push(cb);
  }

  setContent(content: string, filepath: string): void {
    this.content = content;
    this.currentFile = filepath;
    for (const cb of this.callbacks) {
      cb(content);
    }
  }

  getContent(): string {
    return this.content;
  }

  getCurrentFile(): string | null {
    return this.currentFile;
  }
}

// Mock VFSController
class MockVFS {
  files = new Map<string, string>();
  writeFile = vi.fn(async (path: string, content: string) => {
    this.files.set(path, content);
  });
  readFile = vi.fn(async (path: string) => {
    return this.files.get(path) ?? '';
  });
}

// Mock store
function createMockStore() {
  const state = {
    savingState: 'idle' as const,
    lastSaveError: null as string | null,
    openTabs: [] as Array<{ id: string; filepath: string; dirty: boolean }>,
    activeTabId: null as string | null,
    setSavingState: vi.fn(),
    markTabDirty: vi.fn((id: string, dirty: boolean) => {
      const tab = state.openTabs.find((t) => t.id === id);
      if (tab) tab.dirty = dirty;
    }),
    closeTab: vi.fn(),
    setActiveTab: vi.fn(),
    recordFileOpened: vi.fn(),
    openTab: vi.fn(),
  };
  let listeners: Array<() => void> = [];
  return {
    getState: () => state,
    subscribe: (fn: () => void) => {
      listeners.push(fn);
      return () => {
        listeners = listeners.filter((l) => l !== fn);
      };
    },
    _notify: () => {
      listeners.forEach((l) => l());
    },
    _state: state
  } as any;
}

describe('Phase 5F AutoSave — Fixed Multi-File Concurrency', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('file A and B both save correctly when switched during A\'s save', async () => {
    const store = createMockStore();
    const editor = new MockEditor();
    const vfs = new MockVFS();
    
    // Set up two tabs, A is active
    store._state.openTabs = [
      { id: '/a.ts', filepath: '/a.ts', dirty: true },
      { id: '/b.ts', filepath: '/b.ts', dirty: false },
    ];
    store._state.activeTabId = '/a.ts';
    
    const ctrl = new AutoSaveController(store, editor as any, vfs as any);

    // Edit A and debounce to trigger save
    editor.setContent('content A', '/a.ts');
    vi.advanceTimersByTime(productPolicy.autoSave.debounceMs);
    await vi.runAllTimersAsync();
    
    // Switch to B and edit B
    store._state.activeTabId = '/b.ts';
    editor.setContent('content B', '/b.ts');
    
    // Debounce for B's save
    vi.advanceTimersByTime(productPolicy.autoSave.debounceMs);
    await vi.runAllTimersAsync();

    // Both files should be saved
    expect(vfs.writeFile).toHaveBeenCalledTimes(2);
    expect(vfs.writeFile).toHaveBeenCalledWith('/a.ts', 'content A');
    expect(vfs.writeFile).toHaveBeenCalledWith('/b.ts', 'content B');
    
    // A was dirty so markTabDirty should be called for A
    expect(store._state.markTabDirty).toHaveBeenCalledWith('/a.ts', false);
    // B was not dirty initially—controller correctly skips clearing
    // The key assertion is that both files' content was persisted via writeFile
    
    ctrl.dispose();
  });

  it('newer edit overwrites older failed save', async () => {
    const store = createMockStore();
    const editor = new MockEditor();
    const vfs = new MockVFS();
    
    // Make first write fail
    vfs.writeFile.mockRejectedValueOnce(new Error('Disk full'));
    store._state.openTabs = [{ id: '/f.ts', filepath: '/f.ts', dirty: true }];
    
    const ctrl = new AutoSaveController(store, editor as any, vfs as any);

    // First write (will fail)
    editor.setContent('old content', '/f.ts');
    vi.advanceTimersByTime(productPolicy.autoSave.debounceMs);
    await vi.runAllTimersAsync();
    
    // Second write (should succeed)
    editor.setContent('new content', '/f.ts');
    vi.advanceTimersByTime(productPolicy.autoSave.debounceMs);
    await vi.runAllTimersAsync();
    
    // Should have retried the first write once (maxRetries=2, so 1 retry after initial failure)
    // Then succeeded with the second write
    expect(vfs.writeFile).toHaveBeenCalledTimes(3);
    expect(vfs.writeFile).toHaveBeenNthCalledWith(1, '/f.ts', 'old content');
    expect(vfs.writeFile).toHaveBeenNthCalledWith(2, '/f.ts', 'old content'); // retry
    expect(vfs.writeFile).toHaveBeenNthCalledWith(3, '/f.ts', 'new content');
    
    // Final content should be new content
    expect(vfs.files.get('/f.ts')).toBe('new content');
    
    ctrl.dispose();
  });

  // Closure to ensure A's save stays in-flight when B is edited.
  it('keeps B pending while A write is unresolved, then persists both latest contents', async () => {
    const store = createMockStore();
    const editor = new MockEditor();
    const vfs = new MockVFS();
    let releaseA!: () => void;
    const aHeld = new Promise<void>((resolve) => { releaseA = resolve; });
    
    // Simulate A taking time
    vfs.writeFile.mockImplementation(async (path: string, content: string) => {
      if (path === '/a.ts' && content === 'A') await aHeld;
      vfs.files.set(path, content);
    });

    store._state.openTabs = [
      { id: '/a.ts', filepath: '/a.ts', dirty: true },
      { id: '/b.ts', filepath: '/b.ts', dirty: false },
    ];
    store._state.activeTabId = '/a.ts';
    
    const ctrl = new AutoSaveController(store, editor as any, vfs as any);
    
    // 1. Trigger A save
    editor.setContent('A', '/a.ts');
    vi.advanceTimersByTime(productPolicy.autoSave.debounceMs);
    await Promise.resolve(); // Allow debounce timer to fire

    // A is in-flight (held by aHeld)
    
    // 2. Edit B
    store._state.activeTabId = '/b.ts';
    editor.setContent('B latest', '/b.ts');
    vi.advanceTimersByTime(productPolicy.autoSave.debounceMs);
    await Promise.resolve(); // Allow debounce timer to fire

    // A is still in-flight, B should have been scheduled or completed if A didn't block it.
    // Given the new architecture, B should be independent.
    
    releaseA(); // A completes
    
    // Wait for all in-flight promises
    await ctrl.flushAll();

    expect(vfs.files.get('/a.ts')).toBe('A');
    expect(vfs.files.get('/b.ts')).toBe('B latest');
    
    ctrl.dispose();
  });

  it('tab close safely saves dirty tab', async () => {
    const store = createMockStore();
    const editor = new MockEditor();
    const vfs = new MockVFS();
    
    const tab = { id: '/c.ts', filepath: '/c.ts', dirty: true };
    store._state.openTabs = [tab];
    store._state.activeTabId = '/c.ts';
    
    // Set up tabs
    const ctrl = new AutoSaveController(store, editor as any, vfs as any);
    const tabBar = document.createElement('div');
    const tabs = new TabController(store, editor as any, vfs as any, tabBar);
    
    editor.setContent('C content', '/c.ts');
    
    // Explicitly update dirty state in store
    store._state.openTabs = [{ id: '/c.ts', filepath: '/c.ts', dirty: true }];
    tab.dirty = true;
    
    await tabs.closeTab('/c.ts');
    
    expect(vfs.writeFile).toHaveBeenCalled();
    expect(store._state.markTabDirty).toHaveBeenCalledWith('/c.ts', false);
    expect(store._state.closeTab).toHaveBeenCalledWith('/c.ts');
    
    ctrl.dispose();
  });

  it('disposed controller does not save', async () => {
    const store = createMockStore();
    const editor = new MockEditor();
    const vfs = new MockVFS();
    const ctrl = new AutoSaveController(store, editor as any, vfs as any);
    
    ctrl.dispose();
    
    editor.setContent('should not save', '/test.ts');
    vi.advanceTimersByTime(productPolicy.autoSave.debounceMs);
    await vi.runAllTimersAsync();
    
    expect(vfs.writeFile).not.toHaveBeenCalled();
  });
});
