/**
 * Code Editor Live V3.0 — Split Controller
 * Production splitter with pointer capture, rAF, and drag shield.
 */
import type { IDEStore } from '../store/index';

export class SplitController {
  private store: { getState: () => IDEStore; subscribe: (fn: () => void) => () => void };

  constructor(store: { getState: () => IDEStore; subscribe: (fn: () => void) => () => void }) {
    this.store = store;
    this.initVerticalSplitter();
    this.initHorizontalSplitter();

    // React to panel state changes
    store.subscribe(() => {
      const s = store.getState();
      const panel = document.getElementById('panel')!;
      panel.classList.toggle('collapsed', !s.panelVisible);
      if (s.panelVisible) {
        if (s.panelHeightCustomized) {
          panel.style.height = `${s.panelHeight}px`;
        } else {
          panel.style.height = '';
        }
      }
      // Responsive (P1): at <=860px the sidebar is an overlay drawer, so the
      // sidebar-open class must follow sidebar visibility toggles, not only
      // resize events. Without this the Explorer can never be opened at
      // narrow viewports and, when forced open, its fixed z-index overlay
      // intercepts pointer input over editor content.
      const app = document.getElementById('app')!;
      const narrow = window.matchMedia('(max-width: 860px)').matches;
      app.classList.toggle('sidebar-open', narrow && s.sidebarVisible);
    });

    // Re-apply shell layout when crossing the narrow breakpoint (resize/orientation).
    window.addEventListener('resize', () => this.applyLayout());

    // Mobile/tablet single-surface switch (Phase 2 §9): at <=860px the
    // editor and preview cannot coexist usefully, so the split container
    // shows one surface at a time. CSS hides the segmented control above
    // the breakpoint; state here is inert on desktop.
    document.querySelectorAll('.surface-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const surface = (btn as HTMLElement).dataset.surface;
        if (surface === 'editor' || surface === 'preview') this.setSurface(surface);
      });
    });
  }

  private setSurface(surface: 'editor' | 'preview'): void {
    const split = document.getElementById('editor-preview-split');
    if (split) split.dataset.surface = surface;
    document.querySelectorAll('.surface-btn').forEach((b) => {
      const el = b as HTMLElement;
      const active = el.dataset.surface === surface;
      el.classList.toggle('active', active);
      el.setAttribute('aria-pressed', String(active));
    });
    // CodeMirror measures its host; when the editor surface returns its
    // size changes, so force a re-measure rather than leaving a stale box.
    window.dispatchEvent(new Event('resize'));
  }

  applyLayout(): void {
    const s = this.store.getState();
    const editorPane = document.getElementById('editor-pane')!;
    const previewPane = document.getElementById('preview-pane')!;
    const panel = document.getElementById('panel')!;

    editorPane.style.flex = `${s.editorPreviewRatio * 10}`;
    previewPane.style.flex = `${(1 - s.editorPreviewRatio) * 10}`;
    if (s.panelHeightCustomized) {
      panel.style.height = `${s.panelHeight}px`;
    } else {
      panel.style.height = '';
    }
    panel.classList.toggle('collapsed', !s.panelVisible);

    const app = document.getElementById('app')!;
    // Responsive (P1): at small viewports CSS owns the shell grid (sidebar becomes
    // an overlay), so inline columns must not force a 260px sidebar column.
    const narrow = window.matchMedia('(max-width: 860px)').matches;
    if (!narrow && s.sidebarVisible) {
      app.style.gridTemplateColumns = `var(--activity-bar-width) ${s.sidebarWidth}px 1fr`;
    } else {
      app.style.gridTemplateColumns = '';
    }
    app.classList.toggle('sidebar-open', narrow && s.sidebarVisible);
  }

  private initVerticalSplitter(): void {
    const splitter = document.getElementById('v-splitter')!;
    const editorPane = document.getElementById('editor-pane')!;
    const previewPane = document.getElementById('preview-pane')!;
    const container = document.getElementById('editor-preview-split')!;
    const shield = document.getElementById('drag-shield')!;

    // Keyboard-operable separator (Phase 2): ARIA value = editor %.
    const syncAria = () => {
      const ratio = this.store.getState().editorPreviewRatio;
      splitter.setAttribute('tabindex', '0');
      splitter.setAttribute('aria-valuemin', '20');
      splitter.setAttribute('aria-valuemax', '80');
      splitter.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
      splitter.setAttribute('aria-valuetext', `Editor ${Math.round(ratio * 100)} percent`);
    };
    syncAria();
    splitter.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 0.05 : 0.01;
      let next: number | null = null;
      if (e.key === 'ArrowRight') next = this.store.getState().editorPreviewRatio + step;
      else if (e.key === 'ArrowLeft') next = this.store.getState().editorPreviewRatio - step;
      else if (e.key === 'Home') next = 0.2;
      else if (e.key === 'End') next = 0.8;
      if (next === null) return;
      e.preventDefault();
      const clamped = Math.max(0.2, Math.min(0.8, next));
      editorPane.style.flex = `${clamped * 10}`;
      previewPane.style.flex = `${(1 - clamped) * 10}`;
      this.store.getState().setEditorPreviewRatio(clamped);
      syncAria();
    });

    let dragging = false;
    let rafId: number | null = null;

    splitter.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dragging = true;
      splitter.setPointerCapture(e.pointerId);
      splitter.classList.add('dragging');
      shield.classList.add('active');
      shield.style.cursor = 'col-resize';
    });

    splitter.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      if (rafId !== null) return; // throttle to 1 rAF per frame
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const rect = container.getBoundingClientRect();
        const ratio = (e.clientX - rect.left) / rect.width;
        const clamped = Math.max(0.2, Math.min(0.8, ratio));
        editorPane.style.flex = `${clamped * 10}`;
        previewPane.style.flex = `${(1 - clamped) * 10}`;
        this.store.getState().setEditorPreviewRatio(clamped);
      });
    });

    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      splitter.classList.remove('dragging');
      shield.classList.remove('active');
      shield.style.cursor = '';
    };
    splitter.addEventListener('pointerup', stopDrag);
    splitter.addEventListener('pointercancel', stopDrag);
  }

  private initHorizontalSplitter(): void {
    const splitter = document.getElementById('h-splitter')!;
    const panel = document.getElementById('panel')!;
    const shield = document.getElementById('drag-shield')!;

    // Keyboard-operable separator (Phase 2): ARIA value = panel height px.
    const syncAria = () => {
      const h = this.store.getState().panelHeight;
      splitter.setAttribute('aria-hidden', 'false');
      splitter.setAttribute('tabindex', '0');
      splitter.setAttribute('aria-valuemin', '100');
      splitter.setAttribute('aria-valuemax', '600');
      splitter.setAttribute('aria-valuenow', String(Math.round(h)));
      splitter.setAttribute('aria-valuetext', `Panel ${Math.round(h)} pixels`);
    };
    syncAria();
    splitter.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 40 : 10;
      let next: number | null = null;
      if (e.key === 'ArrowUp') next = this.store.getState().panelHeight + step;
      else if (e.key === 'ArrowDown') next = this.store.getState().panelHeight - step;
      else if (e.key === 'Home') next = 100;
      else if (e.key === 'End') next = 600;
      if (next === null) return;
      e.preventDefault();
      const clamped = Math.max(100, Math.min(600, next));
      panel.style.height = `${clamped}px`;
      this.store.getState().setPanelHeight(clamped);
      syncAria();
    });

    let dragging = false;
    let rafId: number | null = null;

    splitter.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dragging = true;
      splitter.setPointerCapture(e.pointerId);
      splitter.classList.add('dragging');
      shield.classList.add('active');
      shield.style.cursor = 'row-resize';
    });

    splitter.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const windowH = window.innerHeight;
        const statusBarH = 24;
        const newHeight = windowH - e.clientY - statusBarH;
        const clamped = Math.max(100, Math.min(600, newHeight));
        panel.style.height = `${clamped}px`;
        this.store.getState().setPanelHeight(clamped);
      });
    });

    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      splitter.classList.remove('dragging');
      shield.classList.remove('active');
      shield.style.cursor = '';
    };
    splitter.addEventListener('pointerup', stopDrag);
    splitter.addEventListener('pointercancel', stopDrag);
  }
}
