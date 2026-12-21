// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TabController } from '../src/ui/TabController';
import { ConsoleController } from '../src/console/ConsoleController';
import { StatusBar } from '../src/ui/StatusBar';
import { SplitController } from '../src/ui/SplitController';
import { IdentityVoice } from '../src/product/IdentityVoice';
import { store } from '../src/store/index';
import type { TabState } from '../src/store/index';

const tab = (path: string, dirty = false): TabState => ({
  id: path,
  filename: path.split('/').pop() ?? path,
  filepath: path,
  dirty,
  language: 'text',
});

// ── Minimal fake store driving TabController ──
function makeTabStore(initial: TabState[], activeId: string | null) {
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((fn) => fn());
  const state: any = {
    openTabs: initial,
    activeTabId: activeId,
    savingState: 'idle',
    setActiveTab: vi.fn((id: string) => { state.activeTabId = id; notify(); }),
    closeTab: vi.fn((id: string) => {
      const idx = state.openTabs.findIndex((t: TabState) => t.id === id);
      state.openTabs = state.openTabs.filter((t: TabState) => t.id !== id);
      if (state.activeTabId === id) {
        state.activeTabId = state.openTabs[Math.min(idx, state.openTabs.length - 1)]?.id ?? null;
      }
      notify();
    }),
    markTabDirty: vi.fn((id: string, dirty: boolean) => {
      state.openTabs = state.openTabs.map((t: TabState) => (t.id === id ? { ...t, dirty } : t));
      notify();
    }),
    recordFileOpened: vi.fn(),
  };
  return {
    state,
    store: {
      getState: () => state,
      subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
    },
    poke: notify,
  };
}

function makeTabs() {
  document.body.innerHTML = `<div id="tab-bar" role="group" aria-label="Open files"></div><div id="breadcrumbs"></div>`;
  const { state, store, poke } = makeTabStore(
    [tab('/a.ts'), tab('/b.ts', true), tab('/c.ts')],
    '/a.ts',
  );
  const editor: any = { openFile: vi.fn(), getContent: () => 'edited content' };
  const vfs: any = { readFile: vi.fn(async () => 'x'), writeFile: vi.fn(async () => undefined) };
  const ctrl = new TabController(store as any, editor, vfs, document.getElementById('tab-bar')!);
  return { ctrl, state, editor, vfs, poke, tabBar: document.getElementById('tab-bar')! };
}

function keydown(el: HTMLElement, key: string): void {
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

describe('Phase 2 — editor tabs (P2-A)', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('close control is a real button with an accessible name', () => {
    const { tabBar } = makeTabs();
    const close = tabBar.querySelector<HTMLButtonElement>('.tab-unit[data-id="/a.ts"] .tab-close');
    expect(close).not.toBeNull();
    expect(close!.tagName).toBe('BUTTON');
    expect(close!.getAttribute('aria-label')).toBe('Close a.ts');
  });

  it('nested interactive elements: tab button and close button are siblings, never nested', () => {
    const { tabBar } = makeTabs();
    const tab = tabBar.querySelector('.tab-unit[data-id="/a.ts"] .tab');
    expect(tab!.tagName).toBe('BUTTON');
    expect(tab!.getAttribute('aria-pressed')).toBe('true');
    const close = tabBar.querySelector('.tab-unit[data-id="/a.ts"] .tab-close');
    expect(close!.closest('.tab')).toBeNull();
    expect((tab as HTMLElement).contains(close)).toBe(false);
    expect((close as HTMLElement).dataset.id).toBeUndefined();
  });

  it('dirty tab announces unsaved changes; clean tab does not', () => {
    const { tabBar } = makeTabs();
    expect(tabBar.querySelector('.tab-unit[data-id="/b.ts"] .tab')!.getAttribute('aria-label')).toContain('unsaved');
    expect(tabBar.querySelector('.tab-unit[data-id="/a.ts"] .tab')!.getAttribute('aria-label') ?? '').not.toContain('unsaved');
  });

  it('roving tabindex: only the active tab is in the tab order', () => {
    const { tabBar } = makeTabs();
    expect(tabBar.querySelector<HTMLElement>('.tab-unit[data-id="/a.ts"] .tab')!.tabIndex).toBe(0);
    expect(tabBar.querySelector<HTMLElement>('.tab-unit[data-id="/b.ts"] .tab')!.tabIndex).toBe(-1);
  });

  it('ArrowRight moves focus and activates the next tab', () => {
    const { tabBar, state } = makeTabs();
    const first = tabBar.querySelector<HTMLElement>('.tab-unit[data-id="/a.ts"] .tab')!;
    first.focus();
    keydown(first, 'ArrowRight');
    expect(state.activeTabId).toBe('/b.ts');
    // Tab bar roving model focuses the new tab; close button is separate.
    expect((document.activeElement as HTMLElement)?.classList?.contains('tab')).toBe(true);
  });

  it('Home/End jump to first/last tab', () => {
    const { tabBar, state } = makeTabs();
    const first = tabBar.querySelector<HTMLElement>('.tab-unit[data-id="/a.ts"] .tab')!;
    first.focus();
    keydown(first, 'End');
    expect(state.activeTabId).toBe('/c.ts');
    keydown(document.activeElement as HTMLElement, 'Home');
    expect(state.activeTabId).toBe('/a.ts');
  });

  it('re-render preserves keyboard focus inside the tab bar', () => {
    const { tabBar, state, poke } = makeTabs();
    state.activeTabId = '/b.ts';
    poke();
    const active = tabBar.querySelector<HTMLElement>('.tab-unit[data-id="/b.ts"] .tab')!;
    active.focus();
    poke();
    expect(tabBar.contains(document.activeElement)).toBe(true);
    expect((document.activeElement as HTMLElement)?.closest('.tab-unit')?.getAttribute('data-id')).toBe('/b.ts');
  });

  it('closing a dirty tab saves through the existing contract first', async () => {
    const { ctrl, vfs, state } = makeTabs();
    await ctrl.closeTab('/b.ts');
    expect(vfs.writeFile).toHaveBeenCalledWith('/b.ts', 'edited content');
    expect(state.openTabs.find((t: TabState) => t.id === '/b.ts')).toBeUndefined();
  });

  it('Tab from a tab moves focus to its close button (keyboard-discoverable)', () => {
    const { tabBar } = makeTabs();
    const tabEl = tabBar.querySelector<HTMLElement>('.tab-unit[data-id="/a.ts"] .tab')!;
    tabEl.focus();
    keydown(tabEl, 'Tab');
    // After tab key, focus moves to the close button (sibling of the tab).
    const closeBtn = document.activeElement as HTMLElement;
    expect(closeBtn.classList.contains('tab-close')).toBe(true);
  });
});

// ── Panel default (Product UX) ──
describe('Phase 2 — bottom panel default (Product UX)', () => {
  afterEach(() => localStorage.removeItem('cel-workspace-v3'));

  it('a new workspace starts with the panel open for recovery discoverability', () => {
    expect(store.getState().panelVisible).toBe(true);
  });

  it('an explicit persisted open preference is preserved', () => {
    localStorage.setItem('cel-workspace-v3', JSON.stringify({ panelVisible: true, panelTab: 'problems' }));
    store.getState().restoreWorkspace();
    expect(store.getState().panelVisible).toBe(true);
    expect(store.getState().panelTab).toBe('problems');
  });

  it('an explicit persisted collapsed preference is preserved', () => {
    localStorage.setItem('cel-workspace-v3', JSON.stringify({ panelVisible: false, panelTab: 'console' }));
    store.getState().restoreWorkspace();
    expect(store.getState().panelVisible).toBe(false);
  });
});

// ── Console empty state (P2-C) ──
describe('Phase 2 — console empty state (P2-C)', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('renders the IdentityVoice empty state when there are no logs', () => {
    document.body.innerHTML = `<div id="console-output"></div><button id="console-clear"></button>`;
    const fakeStore: any = {
      getState: () => ({ consoleLogs: [], addConsoleLog: vi.fn(), clearConsole: vi.fn() }),
      subscribe: () => () => {},
    };
    const ctrl = new ConsoleController(fakeStore);
    (ctrl as any).render();
    const out = document.getElementById('console-output')!;
    expect(out.textContent).toContain(IdentityVoice.emptyState('console'));
    expect(out.querySelector('.console-empty')).not.toBeNull();
  });
});

// ── Status bar / panel tabs / viewport aria (P2-B, P2-C, P2-D) ──
function makeStatusFixture(panelTab = 'console') {
  document.body.innerHTML = `
    <div id="status-build"><span class="status-dot ready"></span><span id="build-text">Ready</span></div>
    <div id="preview-state-status" style="display:none"></div>
    <button class="panel-tab active" data-panel="console">Console</button>
    <button class="panel-tab" data-panel="problems">Problems</button>
    <button class="panel-tab" data-panel="confidence">Confidence</button>
    <button class="panel-tab" data-panel="replay">Replay</button>
    <div class="panel-view active" id="panel-console"></div>
    <div class="panel-view" id="panel-problems"></div>
    <iframe id="preview-frame"></iframe>
    <button class="viewport-btn active" data-viewport="desktop"></button>
    <button class="viewport-btn" data-viewport="tablet"></button>
    <button class="viewport-btn" data-viewport="mobile"></button>`;
  const state: any = {
    buildState: 'ready', buildStatusText: 'Ready', previewMode: 'current',
    projectInsight: null, panelTab, savingState: 'idle', lastSaveError: null,
    diagnostics: [], previewViewport: 'desktop',
    setPanelTab: vi.fn(), togglePanel: vi.fn(), dismissProjectInsight: vi.fn(),
    setPreviewViewport: vi.fn(),
  };
  const fakeStore: any = { getState: () => state, subscribe: () => () => {} };
  const bar = new StatusBar(fakeStore, {} as any);
  return { state, bar };
}

describe('Phase 2 — preview viewport + panel tabs accessibility (P2-B/C)', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('viewport buttons expose aria-pressed with exactly one active', () => {
    makeStatusFixture();
    const btns = [...document.querySelectorAll<HTMLElement>('.viewport-btn')];
    expect(btns.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
  });

  it('panel tabs expose aria-selected with a roving tabindex', () => {
    makeStatusFixture('problems');
    const tabs = [...document.querySelectorAll<HTMLElement>('.panel-tab')];
    const byName = Object.fromEntries(tabs.map((t) => [t.dataset.panel, t]));
    expect(byName.problems.getAttribute('aria-selected')).toBe('true');
    expect(byName.problems.tabIndex).toBe(0);
    expect(byName.console.getAttribute('aria-selected')).toBe('false');
    expect(byName.console.tabIndex).toBe(-1);
    expect(byName.problems.getAttribute('role')).toBe('tab');
  });

  it('ArrowRight on panel tabs activates the next panel', () => {
    const { state } = makeStatusFixture('console');
    const consoleTab = document.querySelector<HTMLElement>('.panel-tab[data-panel="console"]')!;
    consoleTab.focus();
    keydown(consoleTab, 'ArrowRight');
    expect(state.setPanelTab).toHaveBeenCalledWith('problems');
  });
});

// ── Splitter keyboard resize (P2-C/E) ──
describe('Phase 2 — splitter keyboard operation (P2-C)', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  function makeSplitters() {
    document.body.innerHTML = `
      <div id="app" style="display:grid">
        <div id="editor-preview-split">
          <div id="editor-pane"></div>
          <div class="splitter vertical" id="v-splitter" role="separator" tabindex="0"></div>
          <div id="preview-pane"></div>
        </div>
        <div class="splitter horizontal" id="h-splitter" role="separator" tabindex="0"></div>
        <section id="panel"></section>
      </div>
      <div id="drag-shield"></div>`;
    const state: any = {
      editorPreviewRatio: 0.6, panelHeight: 200, panelVisible: true,
      sidebarVisible: true, sidebarWidth: 260,
      setEditorPreviewRatio: vi.fn(), setPanelHeight: vi.fn(),
    };
    const fakeStore: any = { getState: () => state, subscribe: () => () => {} };
    new SplitController(fakeStore);
    return state;
  }

  it('ArrowRight on the vertical splitter widens the editor', () => {
    const state = makeSplitters();
    const sp = document.getElementById('v-splitter')!;
    keydown(sp, 'ArrowRight');
    expect(state.setEditorPreviewRatio).toHaveBeenCalled();
    const arg = state.setEditorPreviewRatio.mock.calls[0][0] as number;
    expect(arg).toBeGreaterThan(0.6);
    expect(sp.getAttribute('aria-valuenow')).not.toBeNull();
    expect(sp.getAttribute('aria-valuemin')).toBe('20');
    expect(sp.getAttribute('aria-valuemax')).toBe('80');
  });

  it('ArrowUp on the panel splitter grows the panel', () => {
    const state = makeSplitters();
    const sp = document.getElementById('h-splitter')!;
    keydown(sp, 'ArrowUp');
    expect(state.setPanelHeight).toHaveBeenCalled();
    const arg = state.setPanelHeight.mock.calls[0][0] as number;
    expect(arg).toBeGreaterThan(200);
  });
});
