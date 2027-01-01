// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorView } from '@codemirror/view';
import { EditorController } from '../src/editor/EditorController';
import { TabController } from '../src/ui/TabController';
import { store } from '../src/store/index';
import type { VFSController } from '../src/vfs/VFSController';

describe('TabController closing and saving files', () => {
  let editor: EditorController;
  let tabs: TabController;
  let disk: Record<string, string>;
  let vfs: VFSController;
  let writeFile: ReturnType<typeof vi.fn>;
  const view = () => (editor as unknown as { view: EditorView }).view;
  const closeButton = (id: string) =>
    document.querySelector<HTMLElement>(`[data-id="${id}"] .tab-close`)!;

  beforeEach(() => {
    document.body.innerHTML = '<div id="tab-bar"></div><div id="breadcrumbs"></div><div id="editor"></div>';
    store.setState({ openTabs: [], activeTabId: null });
    disk = { '/a.js': 'const A = 1;', '/b.js': 'const B = 2;' };
    writeFile = vi.fn(async (path: string, content: string) => { disk[path] = content; });
    vfs = {
      readFile: async (path: string) => disk[path],
      writeFile,
    } as unknown as VFSController;
    editor = new EditorController(document.getElementById('editor')!, store);
    tabs = new TabController(store, editor);
  });
  afterEach(() => view().destroy());

  it.each(['button', 'middle-click'])('restores the next file before save after %s close', async (method) => {
    await tabs.openFile('/a.js', vfs);
    // Preserve the unsaved buffer rather than re-reading a.js from disk.
    view().dispatch({ changes: { from: 0, to: editor.getContent().length, insert: 'const A = 3;' } });
    await tabs.openFile('/b.js', vfs);
    if (method === 'button') closeButton('/b.js').click();
    else closeButton('/b.js').dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }));

    expect(store.getState().activeTabId).toBe('/a.js');
    expect(editor.getCurrentFile()).toBe('/a.js');
    expect(editor.getContent()).toBe('const A = 3;');
    expect(document.getElementById('breadcrumbs')?.textContent).toContain('a.js');
    await tabs.saveActive(vfs);
    expect(disk).toEqual({ '/a.js': 'const A = 3;', '/b.js': 'const B = 2;' });
    expect(store.getState().openTabs[0].dirty).toBe(false);
  });

  it('does not switch the editor when closing an inactive tab', async () => {
    await tabs.openFile('/a.js', vfs);
    await tabs.openFile('/b.js', vfs);
    closeButton('/a.js').click();
    expect(editor.getCurrentFile()).toBe('/b.js');
    expect(editor.getContent()).toBe('const B = 2;');
    await tabs.saveActive(vfs);
    expect(writeFile).toHaveBeenCalledWith('/b.js', 'const B = 2;');
  });

  it('clears the final tab editor and does not save a closed file', async () => {
    await tabs.openFile('/a.js', vfs);
    closeButton('/a.js').click();
    expect(store.getState().activeTabId).toBeNull();
    expect(editor.getCurrentFile()).toBeNull();
    expect(editor.getContent()).toBe('');
    expect(document.getElementById('breadcrumbs')?.textContent).toBe('');
    await tabs.saveActive(vfs);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('refuses to save when the editor file and active tab differ', async () => {
    await tabs.openFile('/a.js', vfs);
    await tabs.openFile('/b.js', vfs);
    store.getState().setActiveTab('/a.js');
    await tabs.saveActive(vfs);
    expect(writeFile).not.toHaveBeenCalled();
    expect(disk['/a.js']).toBe('const A = 1;');
  });

  it('loads an uncached restored tab from disk before enabling save', async () => {
    // A persisted open tab may not have a CodeMirror state after a reload.
    store.getState().openTab({
      id: '/a.js', filepath: '/a.js', filename: 'a.js', dirty: false, language: 'javascript',
    });
    await tabs.openFile('/b.js', vfs);
    closeButton('/b.js').click();
    await tabs.saveActive(vfs);
    expect(writeFile).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(editor.getCurrentFile()).toBe('/a.js'));
    expect(editor.getContent()).toBe('const A = 1;');
    await tabs.saveActive(vfs);
    expect(disk['/a.js']).toBe('const A = 1;');
  });
});
