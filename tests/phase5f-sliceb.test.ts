// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceSearchController } from '../src/search/WorkspaceSearchController';
import { VFSController } from '../src/vfs/VFSController';
import type { TabState } from '../src/store/index';
import { store } from '../src/store/index';

const fsFilesByName = new Map<string, Map<string, string>>();

vi.mock('@isomorphic-git/lightning-fs', () => {
  class LightningFS {
    promises: {
      stat: (path: string) => Promise<{ isDirectory: () => boolean }>;
      mkdir: (path: string) => Promise<void>;
      readFile: (path: string) => Promise<string>;
      writeFile: (path: string, content: string) => Promise<void>;
      unlink: (path: string) => Promise<void>;
      readdir: (path: string) => Promise<string[]>;
    };

    constructor(name: string) {
      const files = new Map<string, string>();
      fsFilesByName.set(name, files);
      const dirs = new Set(['/']);
      this.promises = {
        stat: async (path: string) => {
          if (dirs.has(path)) return { isDirectory: () => true };
          if (files.has(path)) return { isDirectory: () => false };
          throw new Error(`Missing ${path}`);
        },
        mkdir: async (path: string) => { dirs.add(path); },
        readFile: async (path: string) => {
          const content = files.get(path);
          if (content == null) throw new Error(`Missing ${path}`);
          return content;
        },
        writeFile: async (path: string, content: string) => { files.set(path, content); },
        unlink: async (path: string) => {
          if (!files.delete(path)) throw new Error(`Missing ${path}`);
        },
        readdir: async (path: string) => {
          const prefix = path === '/' ? '/' : `${path}/`;
          const names = new Set<string>();
          for (const dir of dirs) {
            if (dir.startsWith(prefix) && dir !== path) {
              const next = dir.slice(prefix.length).split('/')[0];
              if (next) names.add(next);
            }
          }
          for (const file of files.keys()) {
            if (file.startsWith(prefix)) {
              const next = file.slice(prefix.length).split('/')[0];
              if (next) names.add(next);
            }
          }
          return [...names];
        },
      };
    }
  }

  return { default: LightningFS };
});

class MockVFS {
  files = new Map<string, string>();
  readFailures = new Set<string>();

  async listFiles(): Promise<string[]> {
    return [...this.files.keys()].sort();
  }

  async readFile(path: string): Promise<string> {
    if (this.readFailures.has(path)) throw new Error(`Cannot read ${path}`);
    const content = this.files.get(path);
    if (content == null) throw new Error(`Missing ${path}`);
    return content;
  }
}

class MockTabs {
  opened: string[] = [];
  async openFile(path: string): Promise<void> {
    this.opened.push(path);
  }
}

class MockEditor {
  jumps: Array<{ line: number; col?: number }> = [];
  jumpToLine(line: number, col?: number): boolean {
    this.jumps.push({ line, col });
    return true;
  }
}

function renderSearchDom() {
  document.body.innerHTML = `
    <input id="search-input" aria-label="Search files">
    <div id="search-results"></div>
  `;
}

describe('Phase 5F Slice B — global workspace search', () => {
  beforeEach(() => {
    fsFilesByName.clear();
    renderSearchDom();
  });

  it('searches across VFS files and navigates selected result to exact file and line', async () => {
    const vfs = new MockVFS();
    vfs.files.set('/src/App.tsx', 'export function App() {\n  return <main>Needle</main>;\n}\n');
    vfs.files.set('/src/utils.ts', 'export const needleValue = "needle";\n');
    vfs.files.set('/README.md', 'No match here\n');
    const tabs = new MockTabs();
    const editor = new MockEditor();

    new WorkspaceSearchController(vfs as any, tabs as any, editor as any);
    const input = document.getElementById('search-input') as HTMLInputElement;
    input.value = 'needle';
    input.dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect(document.querySelectorAll('.search-result')).toHaveLength(2));

    const results = [...document.querySelectorAll<HTMLElement>('.search-result')];
    expect(results).toHaveLength(2);
    expect(results[0].textContent).toContain('/src/App.tsx');
    expect(results[0].textContent).toContain('2:');
    expect(results[1].textContent).toContain('/src/utils.ts');

    results[0].click();
    await Promise.resolve();

    expect(tabs.opened).toEqual(['/src/App.tsx']);
    expect(editor.jumps).toEqual([{ line: 2, col: 16 }]);
  });

  it('applies literal matching as the default', async () => {
    const vfs = new MockVFS();
    vfs.files.set('/app.ts', 'a1 b2 a3\n');
    new WorkspaceSearchController(vfs as any, new MockTabs() as any, new MockEditor() as any);
    const results = document.getElementById('search-results')!;
    const input = document.getElementById('search-input') as HTMLInputElement;
    input.value = 'a[0-9]';
    input.dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect(document.querySelector('.search-status')?.textContent).toContain('No matches'));
    // Status text lives outside the listbox (role=status sibling).
    expect(document.querySelector('.search-status')?.textContent).toContain('No matches');
  });

  it('applies regex matching when the option is enabled', async () => {
    const vfs = new MockVFS();
    vfs.files.set('/app.ts', 'a1 b2 a3\n');
    renderSearchDom();
    const controller = new WorkspaceSearchController(vfs as any, new MockTabs() as any, new MockEditor() as any, document.getElementById('search-input') as HTMLInputElement, document.getElementById('search-results')!, { regex: true });
    controller['input'].value = 'a[0-9]';
    controller['input'].dispatchEvent(new Event('input'));
    const results = document.getElementById('search-results')!;
    await vi.waitFor(() => expect(results.textContent).toContain('a1'));
    expect(results.textContent).toContain('a3');
  });

  it('applies case-sensitive matching when the option is enabled', async () => {
    const vfs = new MockVFS();
    vfs.files.set('/app.ts', 'Alpha\nALPHA\nalpha\n');
    renderSearchDom();
    const controller = new WorkspaceSearchController(vfs as any, new MockTabs() as any, new MockEditor() as any, document.getElementById('search-input') as HTMLInputElement, document.getElementById('search-results')!, { caseSensitive: true });
    controller['input'].value = 'Alpha';
    controller['input'].dispatchEvent(new Event('input'));
    const results = document.getElementById('search-results')!;
    await vi.waitFor(() => expect(results.textContent).toContain('Alpha'));
    expect(results.textContent).not.toContain('ALPHA');
  });

  it('applies whole-word matching when the option is enabled', async () => {
    const vfs = new MockVFS();
    vfs.files.set('/app.ts', 'catch caterpillar\ncat.\n');
    renderSearchDom();
    const controller = new WorkspaceSearchController(vfs as any, new MockTabs() as any, new MockEditor() as any, document.getElementById('search-input') as HTMLInputElement, document.getElementById('search-results')!, { wholeWord: true });
    controller['input'].value = 'cat';
    controller['input'].dispatchEvent(new Event('input'));
    const results = document.getElementById('search-results')!;
    await vi.waitFor(() => expect(results.textContent).toContain('cat.'));
    expect(results.textContent).not.toContain('catch');
    expect(results.textContent).not.toContain('caterpillar');
  });

  it('combines regex, case-sensitive, and whole-word options', async () => {
    const vfs = new MockVFS();
    vfs.files.set('/app.ts', 'the cat sat\nThe CAT sat\nTHE CAT SITS\n');
    renderSearchDom();
    const controller = new WorkspaceSearchController(vfs as any, new MockTabs() as any, new MockEditor() as any, document.getElementById('search-input') as HTMLInputElement, document.getElementById('search-results')!, { regex: true, caseSensitive: true, wholeWord: true });
    controller['input'].value = '^THE\\sCAT\\s';
    controller['input'].dispatchEvent(new Event('input'));
    const results = document.getElementById('search-results')!;
    await vi.waitFor(() => expect(results.textContent).toContain('THE CAT SITS'));
  });

  it('reports an invalid regex as an error state without crashing', async () => {
    const vfs = new MockVFS();
    vfs.files.set('/app.ts', 'alpha\n');
    renderSearchDom();
    const controller = new WorkspaceSearchController(vfs as any, new MockTabs() as any, new MockEditor() as any, document.getElementById('search-input') as HTMLInputElement, document.getElementById('search-results')!, { regex: true });
    controller['input'].value = '[invalid';
    controller['input'].dispatchEvent(new Event('input'));
    const results = document.getElementById('search-results')!;
    await vi.waitFor(() => expect(document.querySelector('.search-status.error')?.textContent).toContain('Invalid regular expression'));
    expect(document.querySelector('.search-status.error')?.textContent).toContain('Invalid regular expression');
  });

  it('searches across multiple files with results grouped by file', async () => {
    const vfs = new MockVFS();
    vfs.files.set('/a/b.ts', 'x\ny\nx\n');
    vfs.files.set('/c/d.ts', 'z\nx\n');
    renderSearchDom();
    const controller = new WorkspaceSearchController(vfs as any, new MockTabs() as any, new MockEditor() as any, document.getElementById('search-input') as HTMLInputElement, document.getElementById('search-results')!, {});
    controller['input'].value = 'x';
    controller['input'].dispatchEvent(new Event('input'));
    const results = document.getElementById('search-results')!;
    await vi.waitFor(() => expect(results.querySelectorAll('.search-result')).toHaveLength(3));
    expect(results.textContent).toContain('/a/b.ts');
    expect(results.textContent).toContain('/c/d.ts');
  });

  it('keeps query changes while a search is running from showing stale results', async () => {
    let resolveSearch = () => {};
    const originalSearch = WorkspaceSearchController.prototype.search;
    Object.defineProperty(WorkspaceSearchController.prototype, 'search', {
      value: async function (query: string) {
        if (query === 'first') {
          return new Promise<void>((r) => {
            resolveSearch = r;
          });
        }
        return originalSearch.call(this, query);
      },
      writable: true,
    });
    const vfs = new MockVFS();
    vfs.files.set('/a.ts', 'first\nsecond\n');
    vfs.files.set('/b.ts', 'other\n');
    const tabs = new MockTabs();
    const editor = new MockEditor();
    const controller = new WorkspaceSearchController(vfs as any, tabs as any, editor as any);
    const input = controller['input'];

    input.value = 'first';
    input.dispatchEvent(new Event('input'));
    await Promise.resolve();
    input.value = 'second';
    input.dispatchEvent(new Event('input'));

    const results = document.getElementById('search-results')!;
    await vi.waitFor(() => expect(results.textContent).toContain('second'));
    expect(results.textContent).not.toContain('first');

    resolveSearch();
    await Promise.resolve();
    await Promise.resolve();
    const finalResults = document.getElementById('search-results')!;
    expect(finalResults.textContent).toContain('second');
    expect(finalResults.textContent).not.toContain('other');

    Object.defineProperty(WorkspaceSearchController.prototype, 'search', {
      value: originalSearch,
      writable: true,
    });
  });

  it('handles dirty tabs safely', async () => {
    const vfs = new VFSController();
    await vfs.init();
    await vfs.writeFile('/phase5f/dirty.ts', 'before');
    store.getState().openTab({ id: '/phase5f/dirty.ts', filepath: '/phase5f/dirty.ts', filename: 'dirty.ts', dirty: true, language: 'typescript' });
    await expect(vfs.renameFile('/phase5f/dirty.ts', '/phase5f/renamed-dirty.ts')).resolves.toBeUndefined();
    expect(await vfs.readFile('/phase5f/renamed-dirty.ts')).toBe('before');
    expect(await vfs.fileExists('/phase5f/dirty.ts')).toBe(false);
    store.getState().openTabs = [];
    store.getState().activeTabId = null;
  });
});

describe('Phase 5F Slice B — VFS file-operation safety', () => {
  it('creates files only at valid non-colliding paths', async () => {
    const vfs = new VFSController();
    await vfs.init();
    await vfs.createFile('/phase5f/create.ts', 'one');
    await expect(vfs.createFile('/phase5f/create.ts', 'two')).rejects.toThrow(/already exists/i);
    await expect(vfs.createFile('relative.ts', '')).rejects.toThrow(/absolute/i);
    await expect(vfs.createFile('/phase5f/../escape.ts', '')).rejects.toThrow(/Invalid path/i);
    await expect(vfs.readFile('/phase5f/create.ts')).resolves.toBe('one');
  });

  it('renames without overwriting and preserves content', async () => {
    const vfs = new VFSController();
    await vfs.init();
    await vfs.writeFile('/phase5f/rename-source.ts', 'source content');
    await vfs.writeFile('/phase5f/rename-target.ts', 'target content');

    await expect(vfs.renameFile('/phase5f/rename-source.ts', '/phase5f/rename-target.ts')).rejects.toThrow(/already exists/i);
    await vfs.renameFile('/phase5f/rename-source.ts', '/phase5f/renamed.ts');

    await expect(vfs.readFile('/phase5f/renamed.ts')).resolves.toBe('source content');
    await expect(vfs.fileExists('/phase5f/rename-source.ts')).resolves.toBe(false);
  });
});

describe('Phase 5F Slice B — tab references after file operations', () => {
  beforeEach(() => {
    store.setState({ openTabs: [], activeTabId: null });
  });

  it('renames open tab ids, filepaths, filenames, and active reference together', () => {
    const tab: TabState = { id: '/old.ts', filepath: '/old.ts', filename: 'old.ts', dirty: true, language: 'typescript' };
    store.getState().openTab(tab);

    store.getState().renameTabPath('/old.ts', '/src/new.ts');

    expect(store.getState().activeTabId).toBe('/src/new.ts');
    expect(store.getState().openTabs).toEqual([
      { id: '/src/new.ts', filepath: '/src/new.ts', filename: 'new.ts', dirty: true, language: 'typescript' },
    ]);
  });

  it('removes deleted files from open tabs and preserves neighboring active tab', () => {
    store.getState().openTab({ id: '/a.ts', filepath: '/a.ts', filename: 'a.ts', dirty: false, language: 'typescript' });
    store.getState().openTab({ id: '/b.ts', filepath: '/b.ts', filename: 'b.ts', dirty: false, language: 'typescript' });

    store.getState().removeTabForPath('/b.ts');

    expect(store.getState().openTabs.map((tab) => tab.id)).toEqual(['/a.ts']);
    expect(store.getState().activeTabId).toBe('/a.ts');
  });
});
