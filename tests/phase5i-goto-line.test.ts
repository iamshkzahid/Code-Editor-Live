// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from '../src/ui/CommandPalette';

class MockEditor { jumps: Array<[number, number | undefined]> = []; jumpToLine(l: number, c?: number): boolean { this.jumps.push([l, c]); return true; } }
class MockVFS { async listFiles(): Promise<string[]> { return ['/a.ts']; } }
class MockTabs { async openFile(): Promise<void> {} }

function makeStore() {
  return {
    getState: () => ({
      memory: { version: 1, files: [], commands: [] },
      toggleSidebar: vi.fn(), togglePanel: vi.fn(),
      setActiveView: vi.fn(), setPanelTab: vi.fn(),
      resetMemory: vi.fn(),
    }),
  } as any;
}

function setup(editor?: MockEditor) {
  document.body.innerHTML = `
    <dialog id="command-palette"><input id="palette-input"><div id="palette-results"></div></dialog>`;
  const palette = new CommandPalette(makeStore(), new MockVFS() as any, new MockTabs() as any, editor as any);
  return palette;
}

describe('Phase 5I — Go to Line/Column (Cmd/Ctrl+G)', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it('parses "12" and jumps to line 12 with no column', () => {
    const editor = new MockEditor();
    vi.spyOn(window, 'prompt').mockReturnValue('12');
    setup(editor).goToLine();
    expect(editor.jumps).toEqual([[12, undefined]]);
  });

  it('parses "12:5" and passes the column through', () => {
    const editor = new MockEditor();
    vi.spyOn(window, 'prompt').mockReturnValue('12:5');
    setup(editor).goToLine();
    expect(editor.jumps).toEqual([[12, 5]]);
  });

  it('tolerates surrounding whitespace', () => {
    const editor = new MockEditor();
    vi.spyOn(window, 'prompt').mockReturnValue('  7 : 3  ');
    setup(editor).goToLine();
    expect(editor.jumps).toEqual([[7, 3]]);
  });

  it('cancel and invalid input never touch the editor', () => {
    const editor = new MockEditor();
    const palette = setup(editor);
    for (const answer of [null, '', 'abc', '1.5', '-3', '12:', ':5', '12:5:9'] as Array<string | null>) {
      vi.spyOn(window, 'prompt').mockReturnValue(answer as any);
      palette.goToLine();
    }
    expect(editor.jumps).toEqual([]);
  });

  it('without an editor (optional dep) it is a safe no-op', () => {
    vi.spyOn(window, 'prompt').mockReturnValue('5');
    expect(() => setup().goToLine()).not.toThrow();
  });

  it('registers a discoverable palette command with ⌘G shortcut', () => {
    const palette = setup(new MockEditor());
    const cmd = (palette as any).commands.find((c: any) => c.id === 'go-to-line');
    expect(cmd).toBeTruthy();
    expect(cmd.label).toContain('Go to Line');
    expect(cmd.shortcut).toBe('⌘G');
  });
});
