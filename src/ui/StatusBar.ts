/**
 * Code Editor Live V3.0 — Status Bar Controller
 */
import type { IDEStore } from '../store/index';
import type { PanelTab } from '../store/index';
import type { EditorController } from '../editor/EditorController';
import { IdentityVoice } from '../product/IdentityVoice';
import type { FlowEngine } from '../product/FlowEngine';

export class StatusBar {
  private storeUnsubscribe: (() => void) | null = null;
  private flowUnsubscribe: (() => void) | null = null;

  constructor(
    store: { getState: () => IDEStore; subscribe: (fn: () => void) => () => void },
    _editor: EditorController,
    flow?: FlowEngine
  ) {
    const buildText = document.getElementById('build-text')!;
    const buildDot = document.querySelector('#status-build .status-dot') as HTMLElement;
    const previewStateEl = document.getElementById('preview-state-status');

    document.querySelectorAll('.panel-tab').forEach((tab, index, all) => {
      const el = tab as HTMLElement;
      el.setAttribute('role', 'tab');
      el.tabIndex = index === 0 ? 0 : -1;
      el.addEventListener('click', () => {
        const panelName = el.dataset.panel;
        if (panelName) store.getState().setPanelTab(panelName as PanelTab);
      });
      el.addEventListener('keydown', (e) => {
        const key = (e as KeyboardEvent).key;
        if (key !== 'ArrowRight' && key !== 'ArrowLeft' && key !== 'Home' && key !== 'End') return;
        (e as KeyboardEvent).preventDefault();
        const tabs = [...all] as HTMLElement[];
        const idx = tabs.indexOf(el);
        let target: HTMLElement;
        if (key === 'ArrowRight') target = tabs[(idx + 1) % tabs.length];
        else if (key === 'ArrowLeft') target = tabs[(idx - 1 + tabs.length) % tabs.length];
        else if (key === 'Home') target = tabs[0];
        else target = tabs[tabs.length - 1];
        const name = target.dataset.panel;
        if (name) store.getState().setPanelTab(name as PanelTab);
        target.focus({ preventScroll: true });
      });
    });

    document.getElementById('panel-close')?.addEventListener('click', () => {
      store.getState().togglePanel();
    });

    document.querySelectorAll('.viewport-btn').forEach((btn) => {
      (btn as HTMLElement).setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', () => {
        const vp = (btn as HTMLElement).dataset.viewport;
        if (vp) store.getState().setPreviewViewport(vp as 'desktop' | 'tablet' | 'mobile');
      });
    });

    let lastStableStatus = buildText.textContent || 'Ready';
    const render = () => {
      const s = store.getState();

      // A3/P0: Git branch display removed — no fabricated or false branch identity.
      buildDot.className =
      'status-dot ' +
        (s.buildState === 'ready'
          ? 'ready'
          : s.buildState === 'compiling'
            ? 'compiling'
            : s.buildState === 'error'
              ? 'error'
              : 'ready');

      const suppressProgress = s.buildState === 'compiling' && flow?.shouldSuppressNonEssential();
      if (!suppressProgress) {
        buildText.textContent = s.buildStatusText || 'Ready';
        if (s.buildState !== 'compiling') lastStableStatus = buildText.textContent;
      } else {
        buildText.textContent = lastStableStatus;
      }

      if (previewStateEl) {
        previewStateEl.dataset.previewMode = s.previewMode;
        if (s.previewMode === 'last_working') {
          previewStateEl.textContent = IdentityVoice.previewStateLabel('last_working');
          previewStateEl.style.display = ''; // CSS owns narrow-viewport hiding
        } else if (s.previewMode === 'current') {
          previewStateEl.style.display = 'none';
        } else {
          previewStateEl.style.display = 'none';
        }
      }

      const insightEl = document.getElementById('project-insight-status');
      const insightMessage = insightEl?.querySelector('[data-insight-message]');
      if (insightEl) {
        const hasInsight = Boolean(s.projectInsight);
        insightEl.hidden = !hasInsight;
        insightEl.style.display = hasInsight ? 'flex' : 'none';
        insightEl.setAttribute('aria-hidden', String(!hasInsight));
        if (insightMessage) {
          insightMessage.textContent = s.projectInsight
            ? `${s.projectInsight.message} ${s.projectInsight.context}`
            : '';
        }
        const dismiss = document.getElementById('project-insight-dismiss');
        if (dismiss) dismiss.tabIndex = hasInsight ? 0 : -1;
      }

      document.querySelectorAll('.panel-tab').forEach((tab) => {
        const el = tab as HTMLElement;
        const active = el.dataset.panel === s.panelTab;
        el.classList.toggle('active', active);
        el.setAttribute('aria-selected', String(active));
        el.tabIndex = active ? 0 : -1;
      });
      document.querySelectorAll('.panel-view').forEach((view) => {
        const el = view as HTMLElement;
        el.classList.toggle('active', el.id === `panel-${s.panelTab}`);
      });

      const saveStatus = document.getElementById('save-status');
      if (saveStatus) {
        const labels = { idle: '', saving: 'Saving…', saved: 'Saved', failed: `Save failed${s.lastSaveError ? `: ${s.lastSaveError}` : ''}` };
        saveStatus.textContent = labels[s.savingState];
        saveStatus.setAttribute('data-state', s.savingState);
        saveStatus.hidden = s.savingState === 'idle';
      }

      const problemsCount = document.getElementById('problems-count');
      if (problemsCount) {
        const count = s.diagnostics.length;
        problemsCount.textContent = String(count);
        problemsCount.style.display = count > 0 ? '' : 'none';
      }

      document.querySelectorAll('.viewport-btn').forEach((btn) => {
        const el = btn as HTMLElement;
        const active = el.dataset.viewport === s.previewViewport;
        el.classList.toggle('active', active);
        el.setAttribute('aria-pressed', String(active));
      });
      const frame = document.getElementById('preview-frame') as HTMLIFrameElement;
      if (frame) {
        const widths = { desktop: '100%', tablet: '768px', mobile: '375px' };
        frame.style.maxWidth = widths[s.previewViewport];
        frame.style.margin = s.previewViewport === 'desktop' ? '0' : '0 auto';
      }
    };

    document.getElementById('project-insight-dismiss')?.addEventListener('click', () => {
      store.getState().dismissProjectInsight();
    });

    this.storeUnsubscribe = store.subscribe(render);
    this.flowUnsubscribe = flow?.subscribe(render) ?? null;
    render();
  }

  dispose(): void {
    this.storeUnsubscribe?.();
    this.storeUnsubscribe = null;
    this.flowUnsubscribe?.();
    this.flowUnsubscribe = null;
  }
}
