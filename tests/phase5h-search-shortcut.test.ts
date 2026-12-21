// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceSearchController } from '../src/search/WorkspaceSearchController';

class MockVFS {
  files = new Map<string, string>();
  async listFiles(): Promise<string[]> { return [...this.files.keys()]; }
  async readFile(path: string): Promise<string> {
    const c = this.files.get(path);
    if (c === undefined) throw new Error('ENOENT');
    return c;
  }
}

class MockTabs { opened: string[] = []; async openFile(p: string): Promise<void> { this.opened.push(p); } }
class MockEditor { jumps: Array<[number, number | undefined]> = []; jumpToLine(l: number, c?: number): void { this.jumps.push([l, c]); } }

function keydown(init: KeyboardEventInit & { repeat?: boolean; isComposing?: boolean }): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(ev, 'repeat', { value: init.repeat ?? false });
  Object.defineProperty(ev, 'isComposing', { value: init.isComposing ?? false });
  return ev;
}

/** Mirrors the exact production handler wiring in src/main.ts (mod+shift+F). */
function wireShortcut(search: WorkspaceSearchController, setActiveView: (v: string) => void) {
  document.addEventListener('keydown', (e) => {
    if (e.isComposing || e.repeat) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.shiftKey && (e.key === 'F' || e.key === 'f')) {
      e.preventDefault();
      setActiveView('search');
      search.reveal();
    }
  });
}

describe('Phase 5H — Global search shortcut (Cmd/Ctrl+Shift+F)', () => {
  let vfs: MockVFS;
  let tabs: MockTabs;
  let editor: MockEditor;
  let setActiveView: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="view-search">
        <input id="search-input">
        <div id="search-results"></div>
      </div>`;
    vfs = new MockVFS();
    vfs.files.set('/a.ts', 'const needle = 1;\nconst second = 2;');
    tabs = new MockTabs();
    editor = new MockEditor();
    setActiveView = vi.fn();
  });

  afterEach(() => vi.restoreAllMocks());

  it('macOS path: Meta+Shift+F reveals search, focuses + selects input, preserves query/options', async () => {
    const search = new WorkspaceSearchController(vfs as any, tabs as any, editor as any);
    wireShortcut(search, setActiveView);

    const input = document.getElementById('search-input') as HTMLInputElement;
    input.value = 'needle';
    await search.search('needle');
    const regexBox = document.querySelector('[data-search-option="regex"]') as HTMLInputElement;
    regexBox.checked = true;
    regexBox.dispatchEvent(new Event('click', { bubbles: true }));
    await vi.waitFor(() => expect(document.querySelectorAll('.search-result').length).toBeGreaterThan(0));

    const ev = keydown({ key: 'F', metaKey: true, shiftKey: true });
    document.dispatchEvent(ev);

    expect(ev.defaultPrevented).toBe(true);
    expect(setActiveView).toHaveBeenCalledWith('search');
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('needle'.length);
    expect(input.value).toBe('needle'); // query preserved
    expect((document.querySelector('[data-search-option="regex"]') as HTMLInputElement).checked).toBe(true); // option preserved
    expect(document.querySelectorAll('.search-options').length).toBe(1); // no duplicate panel
  });

  it('Win/Linux path: Ctrl+Shift+F (lowercase key) also reveals search', () => {
    const search = new WorkspaceSearchController(vfs as any, tabs as any, editor as any);
    wireShortcut(search, setActiveView);
    const input = document.getElementById('search-input') as HTMLInputElement;

    const ev = keydown({ key: 'f', ctrlKey: true, shiftKey: true });
    document.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(setActiveView).toHaveBeenCalledWith('search');
    expect(document.activeElement).toBe(input);
  });

  it('does not hijack plain F, Shift+F alone, or non-modifier chords', () => {
    const search = new WorkspaceSearchController(vfs as any, tabs as any, editor as any);
    wireShortcut(search, setActiveView);

    for (const init of [
      { key: 'f' },
      { key: 'F', shiftKey: true },
      { key: 'F', metaKey: true },
    ] as KeyboardEventInit[]) {
      const ev = keydown(init);
      document.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(setActiveView).not.toHaveBeenCalled();
  });

  it('ignores composing and repeated key events', () => {
    const search = new WorkspaceSearchController(vfs as any, tabs as any, editor as any);
    wireShortcut(search, setActiveView);

    const composing = keydown({ key: 'F', metaKey: true, shiftKey: true, isComposing: true });
    document.dispatchEvent(composing);
    expect(composing.defaultPrevented).toBe(false);

    const repeat = keydown({ key: 'F', metaKey: true, shiftKey: true, repeat: true });
    document.dispatchEvent(repeat);
    expect(repeat.defaultPrevented).toBe(false);

    expect(setActiveView).not.toHaveBeenCalled();
  });

  it('reveal() is idempotent: repeated presses keep one panel and one listener set', async () => {
    const search = new WorkspaceSearchController(vfs as any, tabs as any, editor as any);
    wireShortcut(search, setActiveView);
    const input = document.getElementById('search-input') as HTMLInputElement;

    for (let i = 0; i < 3; i++) {
      document.dispatchEvent(keydown({ key: 'F', metaKey: true, shiftKey: true }));
    }
    expect(setActiveView).toHaveBeenCalledTimes(3);
    expect(document.querySelectorAll('.search-options').length).toBe(1);
    expect(document.activeElement).toBe(input);

    // No duplicate search runs from a single input event (no extra listeners on input)
    input.value = 'needle';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(document.querySelectorAll('.search-result').length).toBeGreaterThan(0));
    // Summary now lives outside the listbox as a role=status sibling.
    expect(document.querySelectorAll('.search-status').length).toBe(1);
  });

  it('end-to-end: shortcut → query → result click navigates to exact file and line', async () => {
    const search = new WorkspaceSearchController(vfs as any, tabs as any, editor as any);
    wireShortcut(search, setActiveView);
    const input = document.getElementById('search-input') as HTMLInputElement;

    document.dispatchEvent(keydown({ key: 'F', ctrlKey: true, shiftKey: true }));
    input.value = 'needle';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(document.querySelectorAll('.search-result').length).toBe(1));

    const result = document.querySelector('.search-result') as HTMLElement;
    expect(result.dataset.file).toBe('/a.ts');
    expect(result.dataset.line).toBe('1');
    result.click();
    await vi.waitFor(() => expect(tabs.opened).toContain('/a.ts'));
    expect(editor.jumps).toContainEqual([1, 7]);
  });
});
