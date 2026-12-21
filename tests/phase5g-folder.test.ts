// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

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
      rmdir: async (path: string) => { if (!this.dirs.has(path) || [...this.dirs].some((d) => d.startsWith(`${path}/`)) || [...this.files].some(([f]) => f.startsWith(`${path}/`))) throw new Error('ENOTEMPTY'); this.dirs.delete(path); },
      rename: async (oldPath: string, newPath: string) => {
        if (this.dirs.has(oldPath)) {
          for (const dir of [...this.dirs].filter((d) => d === oldPath || d.startsWith(`${oldPath}/`))) { this.dirs.delete(dir); this.dirs.add(newPath + dir.slice(oldPath.length)); }
          return;
        }
        const content = this.files.get(oldPath);
        if (content === undefined) throw new Error('ENOENT');
        this.files.delete(oldPath); this.files.set(newPath, content);
      },
    };
  }
  return { default: FakeFS };
});

const { VFSController } = await import('../src/vfs/VFSController');

describe('Phase 5G — create-in-folder workflow (VFS + FileExplorer)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('createDirectory is idempotent and notifies listeners exactly like file ops', async () => {
    const vfs = new VFSController();
    await vfs.init();
    const notified = vi.fn();
    vfs.onChange(notified);

    await vfs.createDirectory('/src/lib');
    await vfs.createDirectory('/src/lib'); // idempotent — no throw
    expect(notified).toHaveBeenCalledTimes(2);

    // Empty directory produces no file listing and does not break walk
    expect(await vfs.listFiles('/')).toEqual([]);
  });

  it('enumerates empty and nested directories separately from files', async () => {
    const vfs = new VFSController();
    await vfs.init();
    await vfs.createDirectory('/src/components');
    await vfs.createDirectory('/public/images');
    await vfs.createFile('/src/components/Button.tsx', 'export const Button = () => null;');

    expect(await vfs.listFiles('/')).toEqual(['/src/components/Button.tsx']);
    expect(await vfs.listDirectories('/')).toEqual(['/public', '/public/images', '/src', '/src/components']);
    expect(await vfs.readFile('/src/components/Button.tsx')).toContain('Button');
  });

  it('FileExplorer renders empty directories and nested files without phantom nodes', async () => {
    document.body.innerHTML = `
      <ul id="file-tree"></ul>
      <div id="file-operation-status"></div>
      <button id="file-create-btn"></button>
      <button id="folder-create-btn"></button>`;
    const { FileExplorer } = await import('../src/explorer/FileExplorer');
    const vfs = new VFSController();
    await vfs.init();
    await vfs.createDirectory('/src/components');
    await vfs.createDirectory('/public/images');
    await vfs.createFile('/src/components/Button.tsx', 'export const Button = () => null;');
    const tabs = { openFile: vi.fn() };
    const explorer = new FileExplorer(vfs as any, { getState: () => ({ activeTabId: null, openTabs: [] }) } as any, tabs as any);
    await vi.waitFor(() => expect(document.querySelector('[data-path="/src"]')).not.toBeNull());
    expect(document.querySelector('[data-path="/src"]')).not.toBeNull();
    expect(document.querySelector('[data-path="/public"]')).not.toBeNull();
    (document.querySelector('[data-path="/src"]') as HTMLElement).click();
    await vi.waitFor(() => expect(document.querySelector('[data-path="/src/components"]')).not.toBeNull());
    (document.querySelector('[data-path="/public"]') as HTMLElement).click();
    await vi.waitFor(() => expect(document.querySelector('[data-path="/public/images"]')).not.toBeNull());
    expect(document.querySelector('[data-path="/ghost"]')).toBeNull();
  });

  it('preserves non-empty folders when deletion is attempted', async () => {
    document.body.innerHTML = '<ul id="file-tree"></ul><div id="file-operation-status"></div><button id="file-create-btn"></button><button id="folder-create-btn"></button>';
    const vfs = new VFSController();
    await vfs.init();
    await vfs.createDirectory('/src/components');
    await vfs.createFile('/src/components/Button.tsx', 'button');
    const { FileExplorer } = await import('../src/explorer/FileExplorer');
    const explorer = new FileExplorer(vfs as any, { getState: () => ({ activeTabId: null, openTabs: [] }) } as any, { openFile: vi.fn() } as any);
    await vi.waitFor(() => expect(document.querySelector('[data-path="/src"]')).not.toBeNull());
    expect(await explorer.deleteFile('/src', true)).toBe(false);
    expect(await vfs.fileExists('/src/components/Button.tsx')).toBe(true);
    expect(document.getElementById('file-operation-status')?.textContent).toContain('Delete or move nested folders');
  });

  it('renames empty folders through the VFS directory operation', async () => {
    document.body.innerHTML = '<ul id="file-tree"></ul><div id="file-operation-status"></div><button id="file-create-btn"></button><button id="folder-create-btn"></button>';
    const vfs = new VFSController();
    await vfs.init();
    await vfs.createDirectory('/src');
    const { FileExplorer } = await import('../src/explorer/FileExplorer');
    const explorer = new FileExplorer(vfs as any, { getState: () => ({ activeTabId: null, openTabs: [] }) } as any, { openFile: vi.fn() } as any);
    await vi.waitFor(() => expect(document.querySelector('[data-path="/src"]')).not.toBeNull());
    expect(await (explorer as any).startRename('/src', document.querySelector('[data-path="/src"]'))).toBeUndefined();
    const input = document.querySelector<HTMLInputElement>('.rename-input')!;
    input.value = 'source';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(document.querySelector('[data-path="/source"]')).not.toBeNull());
    expect(await vfs.listDirectories('/')).toEqual(['/source']);
  });

  it('createDirectory rejects relative and traversal paths', async () => {
    const vfs = new VFSController();
    await vfs.init();
    await expect(vfs.createDirectory('relative/path')).rejects.toThrow();
    await expect(vfs.createDirectory('/a/../b')).rejects.toThrow();
  });

  it('FileExplorer.createFolder uses inline input, creates, refreshes, and reports', async () => {
    document.body.innerHTML = `
      <ul id="file-tree"></ul>
      <div id="file-operation-status"></div>
      <button id="file-create-btn"></button>
      <button id="folder-create-btn"></button>`;
    const promptSpy = vi.spyOn(window, 'prompt').mockReturnValue('/docs/notes');

    const { FileExplorer } = await import('../src/explorer/FileExplorer');
    const vfs = new VFSController();
    await vfs.init();
    const created = vi.spyOn(vfs, 'createDirectory');
    const tabs = { openFile: vi.fn() };
    const store = { getState: () => ({ activeTabId: null, openTabs: [] }) };

    const explorer = new FileExplorer(vfs as any, store as any, tabs as any);
    const pending = explorer.createFolder();
    await vi.waitFor(() => expect(document.querySelector('.tree-inline-input')).not.toBeNull());
    const input = document.querySelector<HTMLInputElement>('.tree-inline-input')!;
    input.value = 'docs';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const ok = await pending;
    expect(ok).toBe(true);
    expect(created).toHaveBeenCalledWith('/docs');
    expect(promptSpy).not.toHaveBeenCalled();
    expect(document.getElementById('file-operation-status')?.textContent).toContain('Created folder /docs');

    // explorer toolbar button is wired through the same path
    const ok2 = await (explorer as any).createFolder('/notes2');
    expect(ok2).toBe(true);
    expect(created).toHaveBeenCalledWith('/notes2');
  });

  it('FileExplorer.createFolder reports cancellation and errors truthfully', async () => {
    document.body.innerHTML = `
      <ul id="file-tree"></ul>
      <div id="file-operation-status"></div>
      <button id="file-create-btn"></button>
      <button id="folder-create-btn"></button>`;
    const promptSpy = vi.spyOn(window, 'prompt').mockReturnValue(null);

    const { FileExplorer } = await import('../src/explorer/FileExplorer');
    const vfs = new VFSController();
    await vfs.init();
    const tabs = { openFile: vi.fn() };
    const store = { getState: () => ({ activeTabId: null, openTabs: [] }) };
    const explorer = new FileExplorer(vfs as any, store as any, tabs as any);

    // Escape cancels inline creation without a native dialog.
    const pending = explorer.createFolder();
    await vi.waitFor(() => expect(document.querySelector('.tree-inline-input')).not.toBeNull());
    const input = document.querySelector<HTMLInputElement>('.tree-inline-input')!;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(await pending).toBe(false);
    expect(promptSpy).not.toHaveBeenCalled();
    expect(document.getElementById('file-operation-status')?.textContent).toContain('cancelled');

    vi.spyOn(vfs, 'createDirectory').mockRejectedValueOnce(new Error('disk full'));
    expect(await explorer.createFolder('/boom')).toBe(false);
    expect(document.getElementById('file-operation-status')?.textContent).toContain('Could not create folder');
  });
});
