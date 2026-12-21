/**
 * Phase 5F Slice B — Workspace Search
 * Literal full-VFS search using existing VFS, tabs, and editor navigation.
 */
import type { EditorController } from '../editor/EditorController';
import type { VFSController } from '../vfs/VFSController';
import type { TabController } from '../ui/TabController';

interface SearchMatch {
  file: string;
  line: number;
  col: number;
  preview: string;
}

export interface SearchOptions {
  regex: boolean;
  caseSensitive: boolean;
  wholeWord: boolean;
}

const DEFAULT_OPTIONS: SearchOptions = { regex: false, caseSensitive: false, wholeWord: false };
const MAX_FILE_BYTES = 250_000;
const MAX_RESULTS = 100;

const escapeHtml = (value: string) => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

export class WorkspaceSearchController {
  private input: HTMLInputElement;
  private results: HTMLElement;
  private options: SearchOptions;
  private sequence = 0;

  constructor(
    private readonly vfs: VFSController,
    private readonly tabController: TabController,
    private readonly editor: EditorController,
 input: HTMLInputElement | null = document.getElementById('search-input') as HTMLInputElement | null,
 results: HTMLElement | null = document.getElementById('search-results'),
 options: Partial<SearchOptions> = {}
 ) {
    if (!input || !results) throw new Error('Search UI is unavailable');
    this.input = input;
    this.results = results;
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.input.setAttribute('aria-label', this.input.getAttribute('aria-label') ?? 'Search workspace files');
    this.input.setAttribute('autocomplete', 'off');
    this.input.setAttribute('spellcheck', 'false');
    // WAI-ARIA listbox pattern: the listbox itself is focusable and owns the
    // visible focus ring; results are role=option children and the input
    // points at the active option via aria-activedescendant (managed by
    // this controller). Status text lives OUTSIDE the listbox — a listbox
    // may only contain options (axe aria-required-children). The live
    // region is the results container itself before results exist.
    this.results.setAttribute('role', 'listbox');
    this.results.setAttribute('aria-label', 'Workspace search results');
    this.results.setAttribute('tabindex', '0');
    this.input.setAttribute('aria-controls', this.results.id);
    // NOTE: no aria-expanded on the input — axe aria-allowed-attr rejects
    // it on textbox/searchbox (verified empirically). aria-controls +
    // aria-activedescendant carry the relationship instead.
    this.renderOptions();
    this.renderEmpty();

    this.input.addEventListener('input', () => { void this.search(this.input.value); });
    this.results.addEventListener('click', (event) => {
      const option = (event.target as HTMLElement).closest('[data-search-option]') as HTMLInputElement | null;
      if (option) {
        this.options = { ...this.options, [option.dataset.searchOption as keyof SearchOptions]: option.checked };
        void this.search(this.input.value);
        return;
      }
      const selectOption = (event.target as HTMLElement).closest('.search-result') as HTMLElement | null;
      if (!selectOption) return;
      // Options are not buttons: clicking one moves the active descendant
      // there and opens the result. DOM focus intentionally stays on the
      // input (aria-activedescendant pattern) — stealing it to the
      // listbox would break typing-to-search. Focus the listbox only if
      // neither input nor listbox currently holds focus (mouse-only path).
      const active = document.activeElement;
      if (active !== this.input && active !== this.results) {
        this.results.focus({ preventScroll: true });
      }
      const idx = Number(selectOption.dataset.index);
      if (Number.isFinite(idx)) this.setActiveOption(idx);
      void this.openResult(selectOption);
    });
    this.results.addEventListener('keydown', (event) => { void this.handleResultKeydown(event); });
  }

  private renderOptions(): void {
    const existing = this.results.parentElement?.querySelector('.search-options');
    if (existing) existing.remove();
    const container = document.createElement('fieldset');
    container.className = 'search-options';
    container.setAttribute('aria-label', 'Search options');
    container.innerHTML = Object.entries({
      regex: 'Regex',
      caseSensitive: 'Case sensitive',
      wholeWord: 'Whole word',
    }).map(([key, label]) => `<label><input type="checkbox" data-search-option="${key}" ${this.options[key as keyof SearchOptions] ? 'checked' : ''}> ${label}</label>`).join('');
    this.results.parentElement?.insertBefore(container, this.results);
  }

  /**
   * Reveal the search panel and focus its input (Cmd/Ctrl+Shift+F).
   * Query and options are intentionally preserved — this never resets state.
   * The caller is responsible for switching the sidebar view; this only
   * handles focus, and is a no-op for a detached input.
   */
  reveal(): void {
    this.input.focus();
    this.input.select();
  }

  async search(rawQuery: string): Promise<void> {
    const query = rawQuery.trim();
    const run = ++this.sequence;
    if (!query) {
      this.renderEmpty();
      return;
    }

    this.renderStatus(`Searching for “${query}”…`);

    let files: string[];
    try {
      files = await this.vfs.listFiles('/');
    } catch (error) {
      if (run !== this.sequence) return;
      this.renderStatus(`Search failed: ${error instanceof Error ? error.message : 'Could not list workspace files'}`, true);
      return;
    }

    const matches: SearchMatch[] = [];
    const skipped: string[] = [];
    const unreadable: string[] = [];
    let pattern: RegExp;
    try {
      const source = this.options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const wrapped = this.options.wholeWord ? `\\b(?:${source})\\b` : source;
      pattern = new RegExp(wrapped, this.options.caseSensitive ? 'g' : 'gi');
    } catch (error) {
      this.renderStatus(`Invalid regular expression: ${error instanceof Error ? error.message : 'invalid pattern'}`, true);
      return;
    }

    for (const file of files) {
      if (matches.length >= MAX_RESULTS) break;
      try {
        const content = await this.vfs.readFile(file);
        if (content.length > MAX_FILE_BYTES) {
          skipped.push(file);
          continue;
        }
        this.collectMatches(file, content, pattern, matches);
      } catch {
        unreadable.push(file);
      }
    }

    if (run !== this.sequence) return;
    this.renderMatches(query, matches, skipped, unreadable);
  }

  private collectMatches(file: string, content: string, pattern: RegExp, matches: SearchMatch[]): void {
    const lines = content.split(/\r?\n/);
    for (let index = 0; index < lines.length && matches.length < MAX_RESULTS; index += 1) {
      const line = lines[index];
      pattern.lastIndex = 0;
      const match = pattern.exec(line);
      if (match) {
        matches.push({
          file,
          line: index + 1,
          col: match.index + 1,
          preview: line.trim() || '(empty line)',
        });
      }
    }
  }

  /** Status line lives OUTSIDE the listbox (a listbox may only contain
   *  options). Before any results exist the listbox is empty and this
   *  sibling carries the guidance text with role=status. */
  private setStatus(message: string, isError = false): void {
    let status = this.results.parentElement?.querySelector<HTMLElement>('.search-status');
    if (!status) {
      status = document.createElement('div');
      status.className = 'search-status';
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      this.results.parentElement?.insertBefore(status, this.results);
    }
    status.className = 'search-status' + (isError ? ' error' : '');
    status.textContent = message;
  }

  private renderEmpty(): void {
    this.results.innerHTML = '';
    this.input.removeAttribute('aria-activedescendant');
    this.setStatus('Enter a search term to search workspace files.');
  }

  private renderStatus(message: string, isError = false): void {
    this.results.innerHTML = '';
    this.input.removeAttribute('aria-activedescendant');
    this.setStatus(message, isError);
  }

  private renderMatches(query: string, matches: SearchMatch[], skipped: string[], unreadable: string[]): void {
    const notices: string[] = [];
    if (skipped.length > 0) notices.push(`${skipped.length} large file${skipped.length === 1 ? '' : 's'} skipped.`);
    if (unreadable.length > 0) notices.push(`${unreadable.length} file${unreadable.length === 1 ? '' : 's'} could not be searched.`);

    if (matches.length === 0) {
      this.results.innerHTML = '';
      this.input.removeAttribute('aria-activedescendant');
      this.setStatus(`No matches for “${query}”.${notices.length ? ` ${notices.join(' ')}` : ''}`);
      return;
    }

    this.setStatus(`${matches.length} match${matches.length === 1 ? '' : 'es'} for “${query}”.${notices.length ? ` ${notices.join(' ')}` : ''}`);
    this.input.setAttribute('aria-activedescendant', this.optionId(0));
    this.results.innerHTML = `
      <div class="search-list" role="presentation">
        ${matches.map((match, index) => `
          <div class="search-result" role="option" id="${this.optionId(index)}" aria-selected="${index === 0 ? 'true' : 'false'}" tabindex="-1" data-index="${index}" data-file="${escapeHtml(match.file)}" data-line="${match.line}" data-col="${match.col}">
            <span class="search-result-file">${escapeHtml(match.file)}</span>
            <span class="search-result-context"><span class="search-result-line">${match.line}:</span> ${escapeHtml(match.preview)}</span>
          </div>
        `).join('')}
      </div>
    `;
  }

  private optionId(index: number): string {
    return `${this.results.id}-option-${index}`;
  }

  private listOptions(): HTMLElement[] {
    return [...this.results.querySelectorAll<HTMLElement>('[role="option"]')];
  }

  /** Move the active option within the listbox (roving aria-selected +
   *  input aria-activedescendant). DOM focus stays on the input OR the
   *  listbox — both point at the same active option. */
  private setActiveOption(index: number): void {
    const opts = this.listOptions();
    if (opts.length === 0) return;
    const clamped = Math.max(0, Math.min(opts.length - 1, index));
    opts.forEach((opt, i) => opt.setAttribute('aria-selected', i === clamped ? 'true' : 'false'));
    this.input.setAttribute('aria-activedescendant', this.optionId(clamped));
    // scrollIntoView is unimplemented in jsdom — optional-call guards it.
    opts[clamped]?.scrollIntoView?.({ block: 'nearest' });
  }

  private activeIndex(): number {
    const id = this.input.getAttribute('aria-activedescendant');
    return this.listOptions().findIndex((o) => o.id === id);
  }

  private async handleResultKeydown(event: KeyboardEvent): Promise<void> {
    // Listbox keyboard model: arrows move the active option (DOM focus stays
    // on the listbox itself), Enter opens it, Escape clears the active
    // descendant. Clicking an option also moves DOM focus to the listbox.
    const opts = this.listOptions();
    const cur = this.activeIndex();
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.setActiveOption(Math.min(opts.length - 1, (cur < 0 ? 0 : cur) + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.setActiveOption(Math.max(0, (cur < 0 ? 0 : cur) - 1));
        break;
      case 'Home':
        event.preventDefault();
        this.setActiveOption(0);
        break;
      case 'End':
        event.preventDefault();
        this.setActiveOption(opts.length - 1);
        break;
      case 'Enter': {
        const active = opts[Math.max(0, cur)];
        if (active) {
          event.preventDefault();
          await this.openResult(active);
        }
        break;
      }
      case 'Escape':
        this.input.removeAttribute('aria-activedescendant');
        opts.forEach((o) => o.setAttribute('aria-selected', 'false'));
        break;
      default:
        break;
    }
  }

  private async openResult(result: HTMLElement): Promise<void> {
    const file = result.dataset.file;
    const line = Number(result.dataset.line);
    const col = Number(result.dataset.col);
    if (!file || !Number.isFinite(line)) return;

    try {
      await this.tabController.openFile(file, this.vfs);
      this.editor.jumpToLine(line, Number.isFinite(col) ? col : undefined);
    } catch (error) {
      this.renderStatus(`Could not open ${file}: ${error instanceof Error ? error.message : 'file unavailable'}`, true);
    }
  }
}
