// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@isomorphic-git/lightning-fs', () => {
  class FakeFS {
    dirs = new Set(['/']);
    files = new Map<string, string>();
    promises = {
      stat: async (path: string) => {
        if (this.dirs.has(path)) return { isDirectory: () => true };
        if (this.files.has(path)) return { isDirectory: () => false };
        throw new Error('ENOENT');
      },
      mkdir: async (path: string) => { this.dirs.add(path); },
      readFile: async (path: string) => {
        if (!this.files.has(path)) throw new Error('ENOENT');
        return this.files.get(path);
      },
      writeFile: async (path: string, content: string) => { this.files.set(path, content); },
      readdir: async (path: string) => {
        if (!this.dirs.has(path)) throw new Error('ENOENT');
        const prefix = path === '/' ? '/' : `${path}/`;
        const names = new Set<string>();
        for (const d of this.dirs) {
          if (d.startsWith(prefix) && d.length > prefix.length) names.add(d.slice(prefix.length).split('/')[0]);
        }
        for (const f of this.files.keys()) {
          if (f.startsWith(prefix) && f.length > prefix.length) names.add(f.slice(prefix.length).split('/')[0]);
        }
        return [...names];
      },
      unlink: async (path: string) => { this.files.delete(path); },
    };
  }
  return { default: FakeFS };
});

const { VFSController } = await import('../src/vfs/VFSController');
const { FileExplorer } = await import('../src/explorer/FileExplorer');

/** jsdom has no layout: getClientRects() is empty, so the tree's visibility
 *  filter sees nothing. Stub it so every rendered item counts as visible. */
function stubVisible(): void {
  HTMLElement.prototype.getClientRects = function getClientRects() {
    return [{ width: 100, height: 20, top: 0, left: 0, right: 100, bottom: 20, x: 0, y: 0, toJSON: () => ({}) }] as unknown as DOMRectList;
  };
}

async function buildExplorer() {
  document.body.innerHTML = `
    <ul id="file-tree"></ul>
    <div id="file-operation-status"></div>
    <button id="file-create-btn"></button>
    <button id="folder-create-btn"></button>`;
  const vfs = new VFSController();
  await vfs.init();
  await vfs.createFile('/alpha.txt', 'a');
  await vfs.createFile('/beta.txt', 'b');
  await vfs.createDirectory('/src');
  await vfs.createFile('/src/main.ts', 'main');
  await vfs.createFile('/src/util.ts', 'util');
  await vfs.createDirectory('/src/lib');
  await vfs.createFile('/src/lib/deep.ts', 'deep');
  const tabs = { openFile: vi.fn() };
  const store = { getState: () => ({ activeTabId: null, openTabs: [] }) };
  const explorer = new FileExplorer(vfs as any, store as any, tabs as any);
  await new Promise((r) => setTimeout(r, 0)); // initial refresh is async in constructor
  await vi.waitFor(() => expect(document.querySelectorAll('.tree-item').length).toBeGreaterThan(0));
  return { explorer, vfs, tabs };
}

function keydown(el: HTMLElement, key: string): void {
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

const focusedPath = () => (document.activeElement as HTMLElement | null)?.dataset?.path ?? null;

describe('Phase 1.1 — Explorer ARIA tree keyboard model', () => {
  beforeAll(stubVisible);
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('renders exactly one roving-tabindex stop and correct aria-expanded state', async () => {
    await buildExplorer();
    const stops = [...document.querySelectorAll<HTMLElement>('.tree-item[tabindex="0"]')];
    expect(stops).toHaveLength(1);
    expect(document.querySelector<HTMLElement>('[data-path="/src"]')?.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector<HTMLElement>('[data-path="/alpha.txt"]')?.getAttribute('aria-selected')).toBe('false');
  });

  it('ArrowRight expands a collapsed folder and keeps focus on it; ArrowRight again moves to first child', async () => {
    await buildExplorer();
    const src = document.querySelector<HTMLElement>('[data-path="/src"]')!;
    src.focus();
    keydown(src, 'ArrowRight');
    await vi.waitFor(() => expect(document.querySelector<HTMLElement>('[data-path="/src"]')?.getAttribute('aria-expanded')).toBe('true'));
    expect(focusedPath()).toBe('/src'); // focus restored after re-render
    const lib = document.querySelector<HTMLElement>('[data-path="/src/lib"]')!;
    keydown(document.querySelector<HTMLElement>('[data-path="/src"]')!, 'ArrowRight');
    expect(focusedPath()).toBe('/src/lib');
    void lib;
  });

  it('ArrowLeft collapses an expanded folder, then moves to parent from a child', async () => {
    await buildExplorer();
    const src = document.querySelector<HTMLElement>('[data-path="/src"]')!;
    src.focus();
    keydown(src, 'ArrowRight');
    await vi.waitFor(() => expect(document.querySelector<HTMLElement>('[data-path="/src"]')?.getAttribute('aria-expanded')).toBe('true'));
    const srcNow = document.querySelector<HTMLElement>('[data-path="/src"]')!;
    keydown(srcNow, 'ArrowLeft'); // collapse
    await vi.waitFor(() => expect(document.querySelector<HTMLElement>('[data-path="/src"]')?.getAttribute('aria-expanded')).toBe('false'));
    expect(focusedPath()).toBe('/src');
    // expand again, go to child, ArrowLeft returns to parent folder
    keydown(document.querySelector<HTMLElement>('[data-path="/src"]')!, 'ArrowRight');
    await vi.waitFor(() => expect(document.querySelector<HTMLElement>('[data-path="/src"]')?.getAttribute('aria-expanded')).toBe('true'));
    const deep = document.querySelector<HTMLElement>('[data-path="/src/lib/deep.ts"]');
    expect(deep).toBeNull(); // lib still collapsed
    const main = document.querySelector<HTMLElement>('[data-path="/src/main.ts"]')!;
    main.focus();
    keydown(main, 'ArrowLeft');
    expect(focusedPath()).toBe('/src');
  });

  it('Home/End jump to first/last visible items; ArrowDown/Up step through visible items only', async () => {
    await buildExplorer();
    // Derive the rendered order (directories may sort before files) instead of assuming it.
    const visibleOrder = [...document.querySelectorAll<HTMLElement>('.tree-item')].map((el) => el.dataset.path);
    const [firstPath, ...rest] = visibleOrder;
    const lastPath = visibleOrder[visibleOrder.length - 1];
    expect(visibleOrder).not.toContain('/src/main.ts'); // collapsed children are not visible items

    const first = document.querySelector<HTMLElement>(`[data-path="${firstPath}"]`)!;
    first.focus();
    keydown(first, 'End');
    expect(focusedPath()).toBe(lastPath);
    keydown(document.querySelector<HTMLElement>(`[data-path="${lastPath}"]`)!, 'Home');
    expect(focusedPath()).toBe(firstPath);
    // ArrowDown from first lands on the next rendered item; ArrowUp returns.
    keydown(document.querySelector<HTMLElement>(`[data-path="${firstPath}"]`)!, 'ArrowDown');
    expect(focusedPath()).toBe(rest[0]);
    keydown(document.querySelector<HTMLElement>(`[data-path="${rest[0]}"]`)!, 'ArrowUp');
    expect(focusedPath()).toBe(firstPath);
  });

  it('Enter activates a file; Space on a file does not open it', async () => {
    const { tabs } = await buildExplorer();
    const alpha = document.querySelector<HTMLElement>('[data-path="/alpha.txt"]')!;
    alpha.focus();
    keydown(alpha, ' ');
    expect(tabs.openFile).not.toHaveBeenCalled();
    keydown(alpha, 'Enter');
    expect(tabs.openFile).toHaveBeenCalledWith('/alpha.txt', expect.anything());
  });

  it('F2 starts inline rename and Escape cancels with focus back on the treeitem', async () => {
    await buildExplorer();
    const alpha = document.querySelector<HTMLElement>('[data-path="/alpha.txt"]')!;
    alpha.focus();
    keydown(alpha, 'F2');
    await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>('.rename-input')).not.toBeNull());
    const input = document.querySelector<HTMLInputElement>('.rename-input')!;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(document.querySelector('.rename-input')).toBeNull();
    expect(document.getElementById('file-operation-status')?.textContent).toContain('Rename cancelled');
    expect(focusedPath()).toBe('/alpha.txt');
  });

  it('Delete shows inline confirmation; Cancel keeps the file and restores focus', async () => {
    const { vfs } = await buildExplorer();
    const alpha = document.querySelector<HTMLElement>('[data-path="/alpha.txt"]')!;
    alpha.focus();
    keydown(alpha, 'Delete');
    await vi.waitFor(() => expect(document.querySelector('.tree-delete-confirm')).not.toBeNull());
    expect(await vfs.fileExists('/alpha.txt')).toBe(true);
    const cancelBtn = [...document.querySelectorAll<HTMLButtonElement>('.tree-delete-confirm button')].find((b) => b.textContent === 'Cancel')!;
    cancelBtn.click();
    await vi.waitFor(() => expect(document.querySelector('.tree-delete-confirm')).toBeNull());
    expect(await vfs.fileExists('/alpha.txt')).toBe(true);
    expect(document.getElementById('file-operation-status')?.textContent).toContain('Delete cancelled');
    expect(focusedPath()).toBe('/alpha.txt');
  });

  it('dirty files are never deleted through the inline confirmation', async () => {
    document.body.innerHTML = `
      <ul id="file-tree"></ul>
      <div id="file-operation-status"></div>
      <button id="file-create-btn"></button>
      <button id="folder-create-btn"></button>`;
    const vfs = new VFSController();
    await vfs.init();
    await vfs.createFile('/dirty.txt', 'x');
    const tabs = { openFile: vi.fn() };
    const store = {
      getState: () => ({
        activeTabId: '/dirty.txt',
        openTabs: [{ filepath: '/dirty.txt', dirty: true }],
        removeTabForPath: vi.fn(),
      }),
    };
    const deleteSpy = vi.spyOn(vfs, 'deleteFile').mockImplementation(async () => {
      throw new Error('deleteFile should never be called on dirty files');
    });
    const explorer = new FileExplorer(vfs as any, store as any, tabs as any);
    await vi.waitFor(() => expect(document.querySelector('[data-path="/dirty.txt"]')).not.toBeNull());
    const result = await explorer.deleteFile('/dirty.txt', true);
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(result).toBe(false);
    expect(document.getElementById('file-operation-status')?.textContent).toContain('unsaved changes');
    deleteSpy.mockRestore();
  });
});
