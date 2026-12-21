/**
 * Code Editor Live V3.0 — Tab Controller
 * Manages editor tabs with dirty state and file state preservation.
 */
import type { IDEStore, TabState } from '../store/index';
import type { EditorController } from '../editor/EditorController';
import type { VFSController } from '../vfs/VFSController';

/** CSS.escape with a jsdom-safe fallback (jsdom has no CSS global). */
function escapeId(id: string): string {
  const css = (globalThis as any).CSS;
  if (css && typeof css.escape === 'function') return css.escape(id);
  return id.replace(/["\\]/g, '\\$&');
}

export class TabController {
  private store: { getState: () => IDEStore; subscribe: (fn: () => void) => () => void };
  private editor: EditorController;
  private vfs: VFSController;
  private tabBar: HTMLElement;

  constructor(
    store: { getState: () => IDEStore; subscribe: (fn: () => void) => () => void },
    editor: EditorController,
    vfs: VFSController,
    tabBar?: HTMLElement
  ) {
    this.store = store;
    this.editor = editor;
    this.vfs = vfs;
    this.tabBar = tabBar ?? document.getElementById('tab-bar')!;

    // Re-render tabs on state change
    store.subscribe(() => this.renderTabs());
    // Initial render: the subscribe callback only fires on later changes.
    this.renderTabs();

    if (!this.tabBar) return;
    // Handle tab clicks. The tab button and its close button are SIBLINGS
    // inside a .tab-unit wrapper — an interactive control must never
    // contain another interactive control (axe nested-interactive).
    this.tabBar.addEventListener('click', (e) => {
      const unit = (e.target as HTMLElement).closest('.tab-unit') as HTMLElement | null;
      const id = unit?.dataset.id;
      if (!id) return;

      // Close button
      if ((e.target as HTMLElement).closest('.tab-close')) {
        void this.closeTab(id);
        return;
      }

      // Switch tab (click on the tab itself)
      this.switchToTab(id);
    });

    // Middle-click to close
    this.tabBar.addEventListener('auxclick', (e) => {
      if (e.button !== 1) return;
      const unit = (e.target as HTMLElement).closest('.tab-unit') as HTMLElement | null;
      if (unit?.dataset.id) void this.closeTab(unit.dataset.id);
    });

    // Keyboard model (toolbar pattern): roving tabindex, arrow/Home/End
    // move AND activate (automatic activation — the editor has one
    // surface, so a focused-but-inactive tab would leave the editor
    // showing another file). Enter/Space activate the focused tab via
    // native button behaviour. Tab from a tab (or its close button)
    // cycles deterministically through the close buttons, so the
    // keyboard path to "close" never depends on native tab order quirks.
    this.tabBar.addEventListener('keydown', (e) => {
      const unit = (e.target as HTMLElement).closest('.tab-unit') as HTMLElement | null;
      if (!unit?.dataset.id) return;
      const onClose = (e.target as HTMLElement).closest('.tab-close') !== null;
      const tabEl = unit.querySelector<HTMLElement>('.tab');
      const units = [...this.tabBar.querySelectorAll<HTMLElement>('.tab-unit')];
      const idx = units.indexOf(unit);
      const closeBtns = units
        .map((u) => u.querySelector<HTMLButtonElement>('.tab-close'))
        .filter((b): b is HTMLButtonElement => b !== null);
      const activate = (targetUnit: HTMLElement) => {
        e.preventDefault();
        this.switchToTab(targetUnit.dataset.id!);
        // renderTabs() rebuilds the DOM; restore focus to the new active tab.
        const fresh = this.tabBar.querySelector<HTMLElement>(`.tab-unit[data-id="${escapeId(targetUnit.dataset.id!)}"] .tab`);
        fresh?.focus({ preventScroll: true });
      };
      switch (e.key) {
        case 'Tab': {
          e.preventDefault();
          if (closeBtns.length === 0) break;
          const curBtn = unit.querySelector<HTMLButtonElement>('.tab-close');
          const curIdx = curBtn ? closeBtns.indexOf(curBtn) : -1;
          if (onClose) {
            // Already on a close button: Tab cycles to the next close.
            const nextIdx = e.shiftKey
              ? (curIdx - 1 + closeBtns.length) % closeBtns.length
              : (curIdx + 1) % closeBtns.length;
            closeBtns[nextIdx]?.focus({ preventScroll: true });
          } else {
            // From the tab itself: move into its own close button.
            curBtn?.focus({ preventScroll: true });
          }
          break;
        }
        case 'ArrowRight':
          activate(units[(idx + 1) % units.length]);
          break;
        case 'ArrowLeft':
          activate(units[(idx - 1 + units.length) % units.length]);
          break;
        case 'Home':
          activate(units[0]);
          break;
        case 'End':
          activate(units[units.length - 1]);
          break;
        case 'Enter':
        case ' ':
          if (tabEl) activate(unit);
          break;
        default:
          break; // everything else: native behaviour
      }
    });
  }

  async openFile(filepath: string, vfs: VFSController): Promise<void> {
    const filename = filepath.split('/').pop() ?? filepath;
    const ext = filepath.split('.').pop()?.toLowerCase() ?? '';
    const langMap: Record<string, string> = {
      js: 'javascript', jsx: 'jsx', ts: 'typescript', tsx: 'tsx',
      html: 'html', css: 'css', json: 'json', py: 'python', md: 'markdown',
    };

    const tab: TabState = {
      id: filepath,
      filename,
      filepath,
      dirty: false,
      language: langMap[ext] ?? 'text',
    };

    this.store.getState().openTab(tab);

    // Load file content and open in editor
    const content = await vfs.readFile(filepath);
    this.editor.openFile(filepath, content);
    this.store.getState().recordFileOpened(filepath);
    this.updateBreadcrumbs(filepath);
  }

  switchToTab(id: string): void {
    const state = this.store.getState();
    const tab = state.openTabs.find((t) => t.id === id);
    if (!tab) return;
    state.setActiveTab(id);
    // Re-open file in editor (state is cached)
    this.editor.openFile(tab.filepath, ''); // Content comes from cache
    state.recordFileOpened(tab.filepath);
    this.updateBreadcrumbs(tab.filepath);
  }

  async saveActive(): Promise<void> {
    const state = this.store.getState();
    if (!state.activeTabId) return;
    const content = this.editor.getContent();
    const tab = state.openTabs.find((t) => t.id === state.activeTabId);
    if (!tab) return;
    await this.vfs.writeFile(tab.filepath, content);
    state.markTabDirty(tab.id, false);
  }

  async closeTab(id: string): Promise<void> {
    const state = this.store.getState();
    const tab = state.openTabs.find((t) => t.id === id);
    if (!tab) return;
    if (tab.dirty) {
      if (id === state.activeTabId) {
        await this.saveActive();
      } else {
        const active = state.activeTabId;
        state.setActiveTab(id);
        await this.saveActive();
        if (active) state.setActiveTab(active);
      }
      const afterSave = this.store.getState().openTabs.find((t) => t.id === id);
      if (!afterSave || afterSave.dirty) return;
    }
    state.closeTab(id);
  }

  async reopenClosedTab(filepath?: string): Promise<boolean> {
    const state = this.store.getState();
    const target = filepath ?? state.lastClosedTab;
    if (!target) return false;
    try {
      await this.openFile(target, this.vfs);
      this.store.getState().setLastClosedTab(null);
      return true;
    } catch {
      return false;
    }
  }

  setBreadcrumbs(filepath: string): void {
    this.updateBreadcrumbs(filepath);
  }

  private updateBreadcrumbs(filepath: string): void {
    const breadcrumbs = document.getElementById('breadcrumbs');
    if (!breadcrumbs) return;
    const segments = filepath.split('/').filter(Boolean);
    breadcrumbs.innerHTML = segments.map((seg, i) => {
      const isCurrent = i === segments.length - 1;
      return `<span class="breadcrumb-segment${isCurrent ? ' current' : ''}">${seg}</span>${
        isCurrent ? '' : '<span class="breadcrumb-sep">›</span>'
      }`;
    }).join('');
  }

  private scrollActiveTabIntoView(): void {
    const activeId = this.store.getState().activeTabId;
    if (!activeId) return;
    const unitEl = this.tabBar.querySelector<HTMLElement>(`.tab-unit[data-id="${escapeId(activeId)}"]`);
    if (!unitEl) return;
    // Only scroll when the active tab unit is outside the visible strip —
    // manual horizontal scrolling by the user must not be fought on every render.
    const barRect = this.tabBar.getBoundingClientRect();
    const tabRect = unitEl.getBoundingClientRect();
    if (tabRect.left < barRect.left || tabRect.right > barRect.right) {
      unitEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  private renderTabs(restoreFocus = false): void {
    const state = this.store.getState();
    const hadFocusInside = restoreFocus || this.tabBar.contains(document.activeElement);
    const focusedUnit = (document.activeElement as HTMLElement | null)?.closest('.tab-unit') as HTMLElement | null;
    const focusedId = focusedUnit?.dataset.id;
    const focusWasOnClose = (document.activeElement as HTMLElement | null)?.classList.contains('tab-close') ?? false;

    // Layout unit = tab button + its sibling close button. The close
    // control must NEVER be nested inside the tab: an interactive control
    // inside another interactive control is an axe nested-interactive
    // violation, and a second focusable inside role="tab" inside a
    // role="tablist" is an axe aria-required-children violation (verified
    // empirically against axe-core 4.x — the WAI-ARIA tabs pattern cannot
    // host a per-tab close button). So the strip uses the toolbar pattern
    // instead: role="group" container, each tab a <button aria-pressed>,
    // roving tabindex + arrow/Home/End with automatic activation. The
    // editor is a single surface (no tabpanels), so nothing is lost.
    // .tab-unit carries data-id and the border/background so the pair
    // still reads as one tab visually.
    const html = state.openTabs.map((tab) => {
      const isActive = tab.id === state.activeTabId;
      const filename = tab.filename ?? tab.filepath.split('/').pop() ?? tab.id;
      const icon = this.getFileIcon(filename);
      const label = `${filename}${tab.dirty ? ' (unsaved changes)' : ''}`;
      return `
        <div class="tab-unit${isActive ? ' active' : ''}" data-id="${tab.id}">
          <button type="button" class="tab${isActive ? ' active' : ''}" tabindex="${isActive ? '0' : '-1'}" aria-pressed="${isActive}" aria-label="${label}" title="${tab.filepath}">
            <span class="tab-icon">${icon}</span>
            <span class="tab-label">${filename}</span>
            <span class="tab-end">${tab.dirty ? '<span class="tab-dirty" aria-hidden="true"></span>' : ''}</span>
          </button>
          <button type="button" class="tab-close" data-close aria-label="Close ${filename}" title="Close ${filename}">×</button>
        </div>
      `;
    }).join('');

    // Preserve focus: a store-driven re-render (dirty mark, autosave) must
    // not drop keyboard focus to <body>. Restore to the same tab id (and to
    // the close button if focus was there).
    this.tabBar.innerHTML = html;
    this.scrollActiveTabIntoView();

    if (hadFocusInside && focusedId) {
      const unit = this.tabBar.querySelector<HTMLElement>(`.tab-unit[data-id="${escapeId(focusedId)}"]`);
      if (focusWasOnClose) {
        unit?.querySelector<HTMLButtonElement>('.tab-close')?.focus({ preventScroll: true });
      } else {
        unit?.querySelector<HTMLElement>('.tab')?.focus({ preventScroll: true });
      }
    }
  }

  private getFileIcon(filename: string | undefined): string {
    const name = filename ?? '';
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    const colors: Record<string, string> = {
      jsx: '#61DAFB', tsx: '#3178C6', js: '#F7DF1E', ts: '#3178C6',
      html: '#E34F26', css: '#1572B6', json: '#A8A8A8', py: '#3776AB',
      md: '#7B7B7B',
    };
    const color = colors[ext] ?? 'var(--text-tertiary)';
    return `<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><rect x="2" y="1" width="12" height="14" rx="1.5" stroke="${color}" stroke-width="1.2"/><text x="8" y="11" text-anchor="middle" font-size="5" font-weight="600" fill="${color}">${ext.toUpperCase().slice(0, 3)}</text></svg>`;
  }
}
