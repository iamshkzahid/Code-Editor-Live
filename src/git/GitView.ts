/**
 * Code Editor Live — Git View (CONTAINED, A3)
 * Git integration is temporarily unavailable while reliability is improved.
 * The implementation below is preserved for Phase 5F Slice C, not deleted.
 * No fabricated diffs, branch names, authors, or success alerts are reachable.
 */
import type { GitController } from '../git/GitController';
import type { IDEStore } from '../store/index';

export class GitView {
  private container: HTMLElement | null;
  private statusEl: HTMLElement;
  private filesEl: HTMLElement;
  private commitArea: HTMLElement;

  private static readonly IS_ENABLED = false;
  static readonly UNAVAILABLE_MESSAGE = 'Git integration is currently unavailable while we improve its reliability.';

  constructor(
    private readonly git: GitController,
    private readonly store: { getState: () => IDEStore; setState: (fn: (s: IDEStore) => Partial<IDEStore>) => void; subscribe: (listener: () => void) => () => void }
  ) {
    // The Git sidebar content lives in #git-content (see index.html). Never
    // crash boot if the mount point is absent — degrade to a no-op view.
    this.container = document.getElementById('git-content');

    this.statusEl = document.createElement('div');
    this.statusEl.className = 'git-status-header';

    this.filesEl = document.createElement('div');
    this.filesEl.className = 'git-files-list';

    this.commitArea = document.createElement('div');
    this.commitArea.className = 'git-commit-area';
    this.commitArea.innerHTML = `
      <textarea id='git-commit-msg' placeholder='Commit message...'></textarea>
      <button id='git-commit-btn'>Commit Changes</button>
    `;

    if (this.container) {
      this.container.replaceChildren();
      if (!GitView.IS_ENABLED) {
        const note = document.createElement('p');
        note.style.cssText = 'padding: var(--sp-3); color: var(--text-secondary); font-size: 12px; margin: 0;';
        note.textContent = GitView.UNAVAILABLE_MESSAGE;
        note.setAttribute('role', 'status');
        this.container.appendChild(note);
        return;
      }
      this.container.appendChild(this.statusEl);
      this.container.appendChild(this.filesEl);
      this.container.appendChild(this.commitArea);
      this.setupEvents();
      void this.updateUI();
    }
  }

  private setupEvents(): void {
    if (!GitView.IS_ENABLED) return;
    this.commitArea.querySelector('#git-commit-btn')?.addEventListener('click', async () => {
      const msgEl = this.commitArea.querySelector('#git-commit-msg') as HTMLTextAreaElement;
      const message = msgEl.value;
      try {
        await this.git.commit(message);
        msgEl.value = '';
        void this.updateUI();
      } catch {
        // Unreachable while contained; preserved implementation for Slice C.
      }
    });
    // A3 containment: do not subscribe to view changes for suspended Git view
  }

  async updateUI(): Promise<void> {
    if (!GitView.IS_ENABLED) return;
    const status = await this.git.updateStatus();
    if (!status.isInitialized) {
      this.statusEl.innerHTML = `<button id='git-init-btn'>Initialize Repository</button>`;
      this.filesEl.innerHTML = '';
      this.commitArea.style.display = 'none';
      this.statusEl.querySelector('#git-init-btn')?.addEventListener('click', async () => {
        try { await this.git.initRepository(); void this.updateUI(); } catch { /* preserved */ }
      });
      return;
    }
    this.commitArea.style.display = 'flex';
    this.statusEl.innerHTML = `<strong>Branch:</strong> ${status.branch}`;
    const changed = this.store.getState().changedFiles;
    if (changed.length === 0) {
      this.filesEl.innerHTML = '<div class="git-empty">Working tree clean</div>';
    } else {
      this.filesEl.innerHTML = changed.map(file => `
        <div class="git-file-item" data-path="${file.path}">
          <span class="git-badge ${file.status}">${file.status[0].toUpperCase()}</span>
          <span class="git-path">${file.path}</span>
          <button class="git-stage-btn" data-path="${file.path}">Stage</button>
        </div>
      `).join('');
      this.filesEl.querySelectorAll('.git-stage-btn').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          const path = (e.target as HTMLElement).dataset.path!;
          await this.git.stageFile(path);
          void this.updateUI();
        });
      });
    }
  }
}
