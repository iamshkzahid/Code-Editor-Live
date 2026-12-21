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
        for (const d of this.dirs) if (d.startsWith(prefix) && d.length > prefix.length) names.add(d.slice(prefix.length).split('/')[0]);
        for (const f of this.files.keys()) if (f.startsWith(prefix) && f.length > prefix.length) names.add(f.slice(prefix.length).split('/')[0]);
        return [...names];
      },
      unlink: async (path: string) => { this.files.delete(path); },
    };
  }
  return { default: FakeFS };
});

const { VFSController } = await import('../src/vfs/VFSController');

async function seededVFS() {
  const vfs = new VFSController();
  await vfs.init();
  await vfs.createFile('/main.jsx', 'export default function App() { return <h1>Hi</h1>; }');
  await vfs.createFile('/src/lib/util.ts', 'export const x = 1;');
  return vfs;
}

describe('Phase 5J — Workspace export/import', () => {
  afterEach(() => vi.restoreAllMocks());

  it('round-trip: export → fresh VFS → import restores every file verbatim', async () => {
    const source = await seededVFS();
    const bundle = await source.exportWorkspace(new Date('2026-12-10T00:00:00.000Z'));

    expect(bundle.format).toBe('code-editor-live-workspace');
    expect(bundle.version).toBe(1);
    expect(bundle.exportedAt).toBe('2026-12-10T00:00:00.000Z');
    expect(Object.keys(bundle.files).sort()).toEqual(['/main.jsx', '/src/lib/util.ts']);
    expect(bundle.directories).toEqual(['/src', '/src/lib']);

    const target = new VFSController();
    await target.init();
    const written = await target.importWorkspace(JSON.parse(JSON.stringify(bundle)));
    expect(written).toEqual(['/main.jsx', '/src/lib/util.ts']);
    expect(await target.readFile('/main.jsx')).toBe('export default function App() { return <h1>Hi</h1>; }');
    expect(await target.readFile('/src/lib/util.ts')).toBe('export const x = 1;');
    expect(await target.listDirectories('/')).toEqual(['/src', '/src/lib']);
  });

  it('round-trip preserves an empty directory as well as files', async () => {
    const source = await seededVFS();
    await source.createDirectory('/empty-folder');
    const bundle = await source.exportWorkspace();
    expect(bundle.directories).toContain('/empty-folder');

    const target = new VFSController();
    await target.init();
    await target.importWorkspace(bundle);
    expect(await target.listDirectories('/')).toContain('/empty-folder');
  });
  it('import overwrites same-path files and leaves other files untouched', async () => {
    const vfs = await seededVFS();
    await vfs.createFile('/keep.txt', 'keep me');

    const written = await vfs.importWorkspace({
      format: 'code-editor-live-workspace', version: 1, exportedAt: 'x',
      files: { '/main.jsx': 'REPLACED' },
    });
    expect(written).toEqual(['/main.jsx']);
    expect(await vfs.readFile('/main.jsx')).toBe('REPLACED');
    expect(await vfs.readFile('/keep.txt')).toBe('keep me');
    expect(await vfs.readFile('/src/lib/util.ts')).toBe('export const x = 1;');
  });


  it('malformed bundles are rejected wholesale — nothing is written', async () => {
    const vfs = await seededVFS();
    const before = await vfs.readFile('/main.jsx');

    const badBundles: unknown[] = [
      null,
      'a string',
      { format: 'other-app', version: 1, files: {} },
      { format: 'code-editor-live-workspace', version: 2, files: {} },
      { format: 'code-editor-live-workspace', version: 1 }, // no files map
      { format: 'code-editor-live-workspace', version: 1, files: [] },
      { format: 'code-editor-live-workspace', version: 1, files: { '/ok.ts': 'fine', '/a/../evil.ts': 'nope' } }, // traversal → whole import rejected
      { format: 'code-editor-live-workspace', version: 1, files: { '/ok.ts': 42 } }, // non-string content
      { format: 'code-editor-live-workspace', version: 1, files: { 'relative.ts': 'nope' } },
    ];

    for (const bundle of badBundles) {
      await expect(vfs.importWorkspace(bundle)).rejects.toThrow();
      expect(await vfs.fileExists('/ok.ts')).toBe(false); // no partial restore
    }
    expect(await vfs.readFile('/main.jsx')).toBe(before);
  });

  it('empty workspace exports and imports cleanly', async () => {
    const vfs = new VFSController();
    await vfs.init();
    const bundle = await vfs.exportWorkspace();
    expect(bundle.files).toEqual({});
    expect(bundle.directories).toEqual([]);
    expect(await vfs.importWorkspace(bundle)).toEqual([]);
  });

  it('FileExplorer: export downloads JSON; import restores via file input and reports truthfully', async () => {
    document.body.innerHTML = `
      <ul id="file-tree"></ul>
      <div id="file-operation-status"></div>
      <button id="file-create-btn"></button>
      <button id="folder-create-btn"></button>
      <button id="workspace-export-btn"></button>
      <button id="workspace-import-btn"></button>
      <input id="workspace-import-input" type="file">`;

    const { FileExplorer } = await import('../src/explorer/FileExplorer');
    const vfs = await seededVFS();
    const tabs = { openFile: vi.fn() };
    const store = { getState: () => ({ activeTabId: null }) };
    const explorer = new FileExplorer(vfs as any, store as any, tabs as any);

    // --- export path (stub the anchor download; jsdom lacks createObjectURL) ---
    let downloadedBlob: Blob | null = null;
    (URL as any).createObjectURL = (obj: Blob) => { downloadedBlob = obj; return 'blob:mock-url'; };
    (URL as any).revokeObjectURL = () => {};
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    expect(await explorer.exportWorkspace()).toBe(true);
    expect(clickSpy).toHaveBeenCalled();
    expect(downloadedBlob).toBeTruthy();
    const exportedText = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsText(downloadedBlob as Blob);
    });
    const parsed = JSON.parse(exportedText);
    expect(parsed.format).toBe('code-editor-live-workspace');
    expect(parsed.files['/src/lib/util.ts']).toBe('export const x = 1;');
    expect(parsed.directories).toEqual(['/src', '/src/lib']);
    expect(document.getElementById('file-operation-status')?.textContent).toContain('Exported workspace (2 files, 2 folders)');

    // --- import path (simulate chosen file) ---
    const input = document.getElementById('workspace-import-input') as HTMLInputElement;
    const bundle = {
      format: 'code-editor-live-workspace', version: 1, exportedAt: 'now',
      files: { '/imported/hello.ts': 'export const hello = true;' },
    };
    const file = new File([JSON.stringify(bundle)], 'ws.json', { type: 'application/json' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    expect(await explorer.importWorkspaceFromFile(input)).toBe(true);
    expect(await vfs.readFile('/imported/hello.ts')).toBe('export const hello = true;');
    expect(document.getElementById('file-operation-status')?.textContent).toContain('Imported workspace (1 files, 0 folders)');
    expect(input.value).toBe(''); // reset so the same file can be re-chosen

    // --- invalid JSON file reports an error, writes nothing ---
    const bad = new File(['{not json'], 'bad.json', { type: 'application/json' });
    Object.defineProperty(input, 'files', { value: [bad], configurable: true });
    expect(await explorer.importWorkspaceFromFile(input)).toBe(false);
    expect(document.getElementById('file-operation-status')?.textContent).toContain('not valid JSON');

    // --- no file chosen = cancelled ---
    Object.defineProperty(input, 'files', { value: [], configurable: true });
    expect(await explorer.importWorkspaceFromFile(input)).toBe(false);
    expect(document.getElementById('file-operation-status')?.textContent).toContain('cancelled');
  });
});
