/**
 * Code Editor Live V3.0 — File Explorer (P1 Redesign)
 * Nested ARIA treeview with roving tabindex, inline create/rename,
 * and inline delete confirmation. All mutations go through VFSController;
 * dirty files are never renamed or deleted.
 */
import type { VFSController } from '../vfs/VFSController';
import type { IDEStore } from '../store/index';
import type { TabController } from '../ui/TabController';
import type { EditorController } from '../editor/EditorController';

const escapeHtml = (value: string) => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

interface TreeNode {
  path: string;
  name: string;
  isDirectory: boolean;
  children: TreeNode[];
}

/** Build a tree from explicit directory paths and flat file paths. */
function buildTree(files: string[], directories: string[] = []): TreeNode[] {
  const allNodes = new Map<string, TreeNode>();
  const roots: TreeNode[] = [];
  const addNode = (path: string, isDirectory: boolean) => {
    const parts = path.split('/').filter(Boolean);
    if (parts.length === 0) return;
    for (let i = 0; i < parts.length; i++) {
      const currentPath = '/' + parts.slice(0, i + 1).join('/');
      let node = allNodes.get(currentPath);
      const nodeIsDirectory = isDirectory || i < parts.length - 1;
      if (!node) {
        node = { path: currentPath, name: parts[i], isDirectory: nodeIsDirectory, children: [] };
        allNodes.set(currentPath, node);
      } else if (nodeIsDirectory) {
        node.isDirectory = true;
      }
      if (i === 0) {
        if (!roots.includes(node)) roots.push(node);
      } else {
        const parentPath = '/' + parts.slice(0, i).join('/');
        const parent = allNodes.get(parentPath);
        if (parent && !parent.children.includes(node)) parent.children.push(node);
      }
    }
  };
  directories.forEach((path) => addNode(path, true));
  files.forEach((path) => addNode(path, false));
  const foldersFirst = (a: TreeNode, b: TreeNode) =>
    a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : a.isDirectory ? -1 : 1;
  const sortDeep = (n: TreeNode) => { n.children.sort(foldersFirst); n.children.forEach(sortDeep); };
  roots.sort(foldersFirst);
  roots.forEach(sortDeep);
  return roots;
}

export class FileExplorer {
  private vfs: VFSController;
  private store: { getState: () => IDEStore };
  private tabController: TabController;
  private editor?: EditorController;
  private tree: HTMLElement;
  private message: HTMLElement;
  private expandedDirs = new Set<string>();
  private selectedDirectory: string | null = null;
  private files: string[] = [];
  private directories: string[] = [];
  private refreshPromise: Promise<void> | null = null;
  private refreshQueued = false;

  constructor(
    vfs: VFSController,
    store: { getState: () => IDEStore },
    tabController: TabController,
    editor?: EditorController
  ) {
    this.vfs = vfs;
    this.store = store;
    this.tabController = tabController;
    this.editor = editor;
    this.tree = document.getElementById('file-tree')!;
    this.message = document.getElementById('file-operation-status') ?? document.createElement('div');

    // Toolbar
    document.getElementById('file-create-btn')?.addEventListener('click', () => { void this.createFile(); });
    document.getElementById('folder-create-btn')?.addEventListener('click', () => { void this.createFolder(); });
    document.getElementById('workspace-export-btn')?.addEventListener('click', () => { void this.exportWorkspace(); });
    const importInput = document.getElementById('workspace-import-input') as HTMLInputElement | null;
    document.getElementById('workspace-import-btn')?.addEventListener('click', () => importInput?.click());
    importInput?.addEventListener('change', () => { void this.importWorkspaceFromFile(importInput); });

    this.tree.addEventListener('click', (e) => { void this.handleTreeClick(e); });
    this.tree.addEventListener('keydown', (e) => { this.handleKeyDown(e); });

    void this.refresh();
  }

  // ── Rendering ─────────────────────────────────────────────

  async refresh(): Promise<void> {
    if (this.refreshPromise) {
      this.refreshQueued = true;
      await this.refreshPromise;
      return;
    }
    const refreshWork = (async () => {
      [this.files, this.directories] = await Promise.all([
        this.vfs.listFiles('/'),
        this.vfs.listDirectories('/'),
      ]);
      this.renderTree();
    })();
    this.refreshPromise = refreshWork;
    await refreshWork;
    this.refreshPromise = null;
    if (this.refreshQueued) {
      this.refreshQueued = false;
      await this.refresh();
    }
  }

  private renderTree(): void {
    // The static #file-tree <ul> IS the tree: promote it rather than nesting a
    // second <ul role="tree"> inside (ul>ul failed axe "list" rule).
    if (this.tree.getAttribute('role') !== 'tree') {
      this.tree.setAttribute('role', 'tree');
      this.tree.setAttribute('aria-label', 'Files');
    }

    if (this.files.length === 0 && this.directories.length === 0) {
      this.tree.innerHTML = `<li class="tree-empty" role="presentation">No files yet — create your first file above.</li>`;
      return;
    }

    const activeTab = this.store.getState().activeTabId;
    const treeData = buildTree(this.files, this.directories);
    const html = treeData.map((n) => this.renderNode(n, activeTab, 0)).join('');
    this.tree.innerHTML = html;
    // Ensure exactly one roving-tabindex stop exists (active item or first item).
    const focusTarget = this.tree.querySelector('.tree-item.active') ?? this.tree.querySelector('.tree-item');
    if (focusTarget) {
      this.tree.querySelectorAll('.tree-item').forEach((el) => el.setAttribute('tabindex', '-1'));
      focusTarget.setAttribute('tabindex', '0');
    }
  }

  private renderNode(node: TreeNode, activeTab: string | null, depth: number): string {
      const isFolder = node.isDirectory;
      const isActive = node.path === activeTab;
      const isExpanded = isFolder && this.expandedDirs.has(node.path);
      const icon = isFolder
        ? `<svg class="tree-folder-icon" width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><path d="M1 3.5A1.5 1.5 0 0 1 2.5 2h3l1.5 2h6A1.5 1.5 0 0 1 14 5.5v6A1.5 1.5 0 0 1 12.5 13h-10A1.5 1.5 0 0 1 1 11.5v-8Z"/></svg>`
        : `<span class="tree-file-icon" aria-hidden="true">${this.getIcon(node.name)}</span>`;
      const chevron = isFolder
        ? `<span class="tree-chevron" aria-hidden="true">${isExpanded ? '▾' : '▸'}</span>`
        : `<span class="tree-chevron-space" aria-hidden="true"></span>`;
      // Children list must be nested INSIDE the treeitem, not a sibling li.
      // Use a div wrapper for visual separation; the ul[role="group"] provides ARIA grouping.
      const childrenWrap = isFolder && isExpanded && node.children.length > 0
        ? `<div class="tree-children-wrap"><ul class="tree-children" role="group">${node.children.map((c) => this.renderNode(c, activeTab, depth + 1)).join('')}</ul></div>`
        : '';
      const roleAttrs = isFolder
        ? `role="treeitem" aria-expanded="${isExpanded}" aria-haspopup="true"`
        : `role="treeitem"`;
      return `<li class="tree-item${isActive ? ' active' : ''}${isFolder ? ' directory' : ''}" data-path="${escapeHtml(node.path)}" tabindex="-1" ${roleAttrs} aria-selected="${isActive}">${chevron}<span class="tree-item-main">${icon}<span class="tree-item-name">${escapeHtml(node.name)}</span></span><span class="tree-actions"><button type="button" class="tree-action" data-file-action="rename" aria-label="Rename ${escapeHtml(node.name)}" title="Rename">✎</button><button type="button" class="tree-action danger" data-file-action="delete" aria-label="Delete ${escapeHtml(node.name)}" title="Delete">×</button></span>${childrenWrap}</li>`;
    }

  // ── Messaging ─────────────────────────────────────────────

  private setMessage(message: string, isError = false): void {
    this.message.textContent = message;
    this.message.className = `file-operation-status${isError ? ' error' : ''}`;
    this.message.setAttribute('role', 'status');
  }

  private normalizePath(input: string | null): string | null {
    const value = input?.trim();
    if (!value) return null;
    return value.startsWith('/') ? value : `/${value}`;
  }

  private isValidSegmentName(name: string): boolean {
    return name !== '' && name !== '.' && name !== '..' && !/[\\/]/.test(name);
  }

  // ── Create ────────────────────────────────────────────────

  async createFile(pathOrOptions?: string | { name?: string; parent?: string; startInFolder?: string }): Promise<boolean> {
    let resolvedPath: string | null = null;

    if (typeof pathOrOptions === 'string') {
      resolvedPath = this.normalizePath(pathOrOptions);
    } else if (pathOrOptions && (pathOrOptions.name || pathOrOptions.parent || pathOrOptions.startInFolder)) {
      const name = pathOrOptions.name?.trim() ?? '';
      if (!this.isValidSegmentName(name)) {
        this.setMessage('Invalid file name — use a single name without slashes.', true);
        return false;
      }
      const parent = (pathOrOptions.parent ?? pathOrOptions.startInFolder ?? '/').replace(/\/+$/, '') || '/';
      resolvedPath = `${parent}/${name}`;
    } else {
      // Inline creation at the root; focus moves into the input.
      const parent = (this.selectedDirectory ?? '/').replace(/\/+$/, '') || '/';
      const pending = this.insertInlineInput({ placeholder: 'index.html', parent, isFolder: false });
      if (!pending) return false;
      const name = await pending;
      if (!name) { this.setMessage('Create cancelled.'); return false; }
      if (!this.isValidSegmentName(name.name)) {
        this.setMessage('Invalid file name — use a single name without slashes.', true);
        await this.refresh();
        return false;
      }
      resolvedPath = parent === '/' ? `/${name.name}` : `${parent}/${name.name}`;
    }

    if (!resolvedPath) { this.setMessage('Create cancelled.'); return false; }
    try {
      await this.vfs.createFile(resolvedPath, '');
      const parts = resolvedPath.split('/').filter(Boolean);
      for (let i = 1; i < parts.length; i++) this.expandedDirs.add('/' + parts.slice(0, i).join('/'));
      await this.refresh();
      this.highlightActive(resolvedPath);
      this.setMessage(`Created ${resolvedPath}.`);
      await this.tabController.openFile(resolvedPath, this.vfs);
      this.checkCloseMobileSidebar();
      return true;
    } catch (error) {
      await this.refresh();
      const msg = `Could not create file: ${error instanceof Error ? error.message : 'unknown error'}`;
      this.setMessage(msg, true);
      return false;
    }
  }

  async createFolder(path?: string): Promise<boolean> {
    let resolvedPath: string | null = null;
    if (typeof path === 'string') {
      resolvedPath = this.normalizePath(path);
    } else {
      const pending = this.insertInlineInput({ placeholder: 'new-folder', parent: this.selectedDirectory ?? '/', isFolder: true });
      if (!pending) return false;
      const name = await pending;
      if (!name) { this.setMessage('Create cancelled.'); return false; }
      if (!this.isValidSegmentName(name.name)) {
        this.setMessage('Invalid folder name — use a single name without slashes.', true);
        await this.refresh();
        return false;
      }
      const parent = (this.selectedDirectory ?? '/').replace(/\/+$/, '') || '/';
      resolvedPath = parent === '/' ? `/${name.name}` : `${parent}/${name.name}`;
    }
    if (!resolvedPath) { this.setMessage('Create cancelled.'); return false; }
    try {
      await this.vfs.createDirectory(resolvedPath);
      this.expandedDirs.add(resolvedPath);
      await this.refresh();
      this.setMessage(`Created folder ${resolvedPath}.`);
      return true;
    } catch (error) {
      await this.refresh();
      const msg = `Could not create folder: ${error instanceof Error ? error.message : 'unknown error'}`;
      this.setMessage(msg, true);
      return false;
    }
  }

  /** Insert an inline text input at the top of the tree; resolves with the entered
      name (trimmed) or null on cancel/Escape. */
  private insertInlineInput(options: { placeholder: string; parent: string; isFolder?: boolean }): Promise<{ name: string } | null> {
    this.tree.querySelector('.tree-inline-create')?.remove();
    const container = this.tree.querySelector('[role="tree"]') ?? this.tree;
    const li = document.createElement('li');
    li.className = 'tree-inline-create';
    li.setAttribute('role', 'presentation');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'tree-inline-input';
    input.placeholder = options.placeholder;
    input.setAttribute('aria-label', options.isFolder ? 'New folder name' : 'New file name');
    li.appendChild(input);
    container.prepend(li);

    return new Promise<{ name: string } | null>((resolve) => {
      let settled = false;
      const finish = (value: { name: string } | null) => {
        if (settled) return;
        settled = true;
        input.removeEventListener('keydown', onKey);
        input.removeEventListener('blur', onBlur);
        li.remove();
        resolve(value);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const v = input.value.trim();
          finish(v === '' ? null : { name: v });
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(null);
        }
      };
      const onBlur = () => {
        const v = input.value.trim();
        finish(v === '' ? null : { name: v });
      };
      input.addEventListener('keydown', onKey);
      input.addEventListener('blur', onBlur);
      requestAnimationFrame(() => { input.focus(); input.select(); });
    });
  }

  // ── Rename ────────────────────────────────────────────────

  private async startRename(oldPath: string, item: HTMLElement): Promise<void> {
    const state = this.store.getState();
    const tab = state.openTabs.find((t) => t.filepath === oldPath);
    if (tab?.dirty) {
      this.setMessage('Save or resolve the unsaved changes on this file before renaming it.', true);
      return;
    }
    const nameEl = item.querySelector('.tree-item-name') as HTMLElement | null;
    if (!nameEl) return;
    const currentName = nameEl.textContent?.trim() ?? '';
    const input = document.createElement('input');
    input.type = 'text';
    input.value = currentName;
    input.className = 'tree-inline-input rename-input';
    input.setAttribute('aria-label', `Rename ${currentName} to`);
    nameEl.textContent = '';
    nameEl.appendChild(input);
    input.focus();
    input.select();

    let settled = false;
    const cleanup = (text: string) => {
      input.removeEventListener('keydown', onKey);
      input.removeEventListener('blur', onBlur);
      if (!settled) { settled = true; nameEl.textContent = text; }
      // Removing the input would drop focus to <body>; return it to the treeitem.
      item.focus();
    };
    const commit = async () => {
      const newName = input.value.trim();
      if (!newName || newName === currentName) {
        cleanup(currentName);
        this.setMessage('Rename cancelled.');
        return;
      }
      if (!this.isValidSegmentName(newName)) {
        cleanup(currentName);
        this.setMessage('Invalid name — use a single name without slashes.', true);
        return;
      }
      const isFolder = item.classList.contains('directory');
      const dir = oldPath.substring(0, oldPath.lastIndexOf('/')) || '/';
      const newPath = `${dir === '/' ? '' : dir}/${newName}`;
      cleanup(currentName);
      try {
        if (isFolder) {
          const newPath = `${dir === '/' ? '' : dir}/${newName}`;
          await this.vfs.renameDirectory(oldPath, newPath);
          const prefix = `${oldPath}/`;
          for (const child of this.files.filter((f) => f.startsWith(prefix))) {
            const moved = newPath + child.slice(oldPath.length);
            state.renameTabPath(child, moved);
            this.editor?.renameEditorFile(child, moved);
          }
          // Folder rename: if a descendant file tab is open, refresh its
          // breadcrumb so every visible path agrees on the new location.
          const stateAfter = this.store.getState();
          const activeTab = stateAfter.openTabs.find((t) => t.filepath.startsWith(prefix));
          if (activeTab) this.tabController.setBreadcrumbs(activeTab.filepath);
          this.setMessage(`Renamed folder ${oldPath} to ${newPath}.`);
        } else {
          await this.vfs.renameFile(oldPath, newPath);
          state.renameTabPath(oldPath, newPath);
          this.editor?.renameEditorFile(oldPath, newPath);
          this.tabController.setBreadcrumbs(newPath);
          this.setMessage(`Renamed ${oldPath} to ${newPath}.`);
        }
        await this.refresh();
        this.highlightActive(newPath);
      } catch (error) {
        const msg = `Could not rename: ${error instanceof Error ? error.message : 'unknown error'}`;
        this.setMessage(msg, true);
        await this.refresh();
      }
    };
    const cancel = () => { cleanup(currentName); this.setMessage('Rename cancelled.'); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); void commit(); }
      else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    };
    const onBlur = () => { if (input.value.trim() && input.value.trim() !== currentName) void commit(); else cancel(); };
    input.addEventListener('keydown', onKey);
    input.addEventListener('blur', onBlur);
  }

  async renameFile(oldPath: string, newPath?: string): Promise<boolean> {
    const resolved = newPath ? this.normalizePath(newPath) : null;
    if (!resolved) {
      // Programmatic callers must supply the target; never fall back to a native dialog.
      this.setMessage('Rename cancelled.');
      return false;
    }
    const state = this.store.getState();
    const tab = state.openTabs.find((openTab) => openTab.filepath === oldPath);
    if (tab?.dirty) {
      this.setMessage('Save or resolve unsaved changes before renaming this file.', true);
      return false;
    }
    try {
      await this.vfs.renameFile(oldPath, resolved);
      state.renameTabPath(oldPath, resolved);
      this.editor?.renameEditorFile(oldPath, resolved);
      this.tabController.setBreadcrumbs(resolved);
      await this.refresh();
      this.highlightActive(resolved);
      this.setMessage(`Renamed ${oldPath} to ${resolved}.`);
      return true;
    } catch (error) {
      const msg = `Could not rename file: ${error instanceof Error ? error.message : 'unknown error'}`;
      this.setMessage(msg, true);
      return false;
    }
  }

  // ── Delete ────────────────────────────────────────────────

  async deleteFile(path: string, confirmed?: boolean): Promise<boolean> {
    const state = this.store.getState();
    const isFolder = path !== '/' && (this.directories.includes(path) || !this.files.includes(path));
    const tab = state.openTabs.find((openTab) => openTab.filepath === path);
    if (tab?.dirty) {
      this.setMessage('Save or resolve the unsaved changes on this file before deleting it.', true);
      return false;
    }

    if (confirmed === false) {
      // Inline confirmation: show a confirm strip; nothing is deleted yet.
      const item = this.findItem(path);
      if (!item) return false;
      this.setMessage(`Confirm deletion of ${path} — use the inline controls to confirm or cancel.`);
      const confirmEl = document.createElement('span');
      confirmEl.className = 'tree-delete-confirm';
      confirmEl.setAttribute('role', 'group');
      confirmEl.setAttribute('aria-label', `Confirm deletion of ${path}`);
      const label = document.createElement('span');
      label.className = 'tree-delete-text';
      label.textContent = `Delete ${path}?`;
      const yes = document.createElement('button');
      yes.type = 'button';
      yes.className = 'tree-action danger';
      yes.textContent = 'Delete';
      const no = document.createElement('button');
      no.type = 'button';
      no.className = 'tree-action';
      no.textContent = 'Cancel';
      confirmEl.append(label, yes, no);
      item.querySelector('.tree-actions')?.replaceWith(confirmEl);
      const restoreFocus = () => item.focus();
      const cleanup = () => { confirmEl.remove(); void this.refresh(); };
      yes.addEventListener('click', () => { confirmEl.remove(); void this.deleteFile(path, true); void restoreFocus(); });
      no.addEventListener('click', () => { cleanup(); this.setMessage('Delete cancelled.'); restoreFocus(); });
      yes.focus();
      return true;
    }

    if (confirmed !== true) {
      // Safety: never delete without explicit confirmation.
      this.setMessage(`Insufficient confirmation to delete ${path}.`);
      return false;
    }

    try {
      if (isFolder) {
        const prefix = `${path}/`;
        const children = this.files.filter((f) => f.startsWith(prefix));
        for (const child of children) {
          const childTab = this.store.getState().openTabs.find((t) => t.filepath === child);
          if (childTab?.dirty) {
            this.setMessage('Save or resolve unsaved changes to a file inside this folder before deleting it.', true);
            return false;
          }
        }
        const nestedDirectories = this.directories.filter((directory) => directory.startsWith(prefix));
        if (nestedDirectories.length > 0) {
          this.setMessage('Delete or move nested folders before deleting this folder.', true);
          await this.refresh();
          return false;
        }
        if (children.length > 0) {
          this.setMessage('Delete the files inside this folder before deleting the folder.', true);
          await this.refresh();
          return false;
        }
        await this.vfs.deleteDirectory(path);
        this.setMessage(`Deleted folder ${path}.`);
        await this.refresh();
        return true;
      } else {
        await this.vfs.deleteFile(path);
        this.store.getState().removeTabForPath(path);
        this.editor?.removeEditorFile(path);
        this.setMessage(`Deleted ${path}.`);
      }
      await this.refresh();
      return true;
    } catch (error) {
      const msg = `Could not delete file: ${error instanceof Error ? error.message : 'unknown error'}`;
      this.setMessage(msg, true);
      await this.refresh();
      return false;
    }
  }

  private findItem(path: string): HTMLElement | null {
    const escaped = path.split('"').join('&quot;');
    return this.tree.querySelector(`.tree-item[data-path="${escaped}"]`) as HTMLElement | null;
  }

  // ── Tree interaction ──────────────────────────────────────

  private async handleTreeClick(e: MouseEvent): Promise<void> {
    const target = e.target as HTMLElement;
    const item = target.closest('.tree-item') as HTMLElement | null;
    if (!item) return;
    const filepath = item.dataset.path;
    if (!filepath) return;

    const action = target.closest('[data-file-action]') as HTMLElement | null;
    if (action?.dataset.fileAction === 'rename') {
      e.preventDefault();
      await this.startRename(filepath, item);
      return;
    }
    if (action?.dataset.fileAction === 'delete') {
      e.preventDefault();
      await this.deleteFile(filepath, false);
      return;
    }

    if (item.classList.contains('directory')) {
      this.selectedDirectory = filepath;
      void this.toggleDirectory(filepath, true);
      item.focus();
      return;
    }
    await this.tabController.openFile(filepath, this.vfs);
    this.checkCloseMobileSidebar();
    this.highlightActive(filepath);
    this.setRoving(item);
  }

  private async toggleDirectory(path: string, restoreFocus = false): Promise<void> {
    if (this.expandedDirs.has(path)) this.expandedDirs.delete(path);
    else this.expandedDirs.add(path);
    await this.refresh();
    // refresh() rebuilds the DOM, so restore focus to the same folder item —
    // otherwise keyboard/pointer users lose their place in the tree.
    if (restoreFocus) {
      const el = this.findItem(path);
      if (el) this.setRoving(el);
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT') return; // inline inputs handle their own keys
    const item = target.closest('.tree-item') as HTMLElement | null;
    if (!item) return;
    const path = item.dataset.path;
    if (!path) return;
    const allItems = Array.from(this.tree.querySelectorAll('.tree-item')) as HTMLElement[];
    const idx = allItems.indexOf(item);
    const visible = (el: HTMLElement) => el.getClientRects().length > 0;

    switch (e.key) {
      case ' ':
        e.preventDefault();
        // Space toggles folder expansion (WAI-ARIA treeview); files use Enter to activate.
        if (this.expandedDirs.has(path) || this.files.some((f) => f.startsWith(`${path}/`))) {
          void this.toggleDirectory(path, true);
        } else {
          // Leaf file: no-op beyond preventing scroll.
        }
        break;
      case 'Enter':
        e.preventDefault();
        if (item.classList.contains('directory')) {
          this.selectedDirectory = path;
          void this.toggleDirectory(path, true);
        } else {
          void this.tabController.openFile(path, this.vfs);
        }
        break;
      case 'ArrowRight':
        e.preventDefault();
        if (item.classList.contains('directory')) {
          this.selectedDirectory = path;
          if (!this.expandedDirs.has(path)) void this.toggleDirectory(path, true);
          else {
            const child = allItems.slice(idx + 1).find((el) => visible(el));
            if (child) this.setRoving(child);
          }
        }
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (item.classList.contains('directory') && this.expandedDirs.has(path)) {
          void this.toggleDirectory(path, true);
        } else {
          const parent = this.findParentItem(item);
          if (parent) this.setRoving(parent);
        }
        break;
      case 'ArrowDown': {
        e.preventDefault();
        const next = allItems.slice(idx + 1).find((el) => visible(el));
        if (next) this.setRoving(next);
        break;
      }
      case 'ArrowUp': {
        e.preventDefault();
        const prev = allItems.slice(0, idx).reverse().find((el) => visible(el));
        if (prev) this.setRoving(prev);
        break;
      }
      case 'Home': {
        e.preventDefault();
        const first = allItems.find((el) => visible(el));
        if (first) this.setRoving(first);
        break;
      }
      case 'End': {
        e.preventDefault();
        const last = allItems.slice().reverse().find((el) => visible(el));
        if (last) this.setRoving(last);
        break;
      }
      case 'F2':
        e.preventDefault();
        void this.startRename(path, item);
        break;
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        void this.deleteFile(path, false);
        break;
      default:
        break;
    }
  }

  private findParentItem(item: HTMLElement): HTMLElement | null {
    // Structure (A3 fix): children ul[role="group"] nested INSIDE parent treeitem li.
    // Parent is the closest ancestor treeitem that owns this item's group.
    let group = item.parentElement?.closest('.tree-children') as HTMLElement | null;
    while (group) {
      const parentItem = group.closest('.tree-item') as HTMLElement | null;
      if (parentItem && parentItem !== item) return parentItem;
      group = parentItem?.parentElement?.closest('.tree-children') as HTMLElement | null;
    }
    return null;
  }

  private setRoving(item: HTMLElement): void {
    this.tree.querySelectorAll('.tree-item').forEach((el) => el.setAttribute('tabindex', '-1'));
    item.setAttribute('tabindex', '0');
    item.focus();
  }

  // ── Export / Import ───────────────────────────────────────

  async exportWorkspace(): Promise<boolean> {
    try {
      const bundle = await this.vfs.exportWorkspace();
      const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'code-editor-live-workspace.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      this.setMessage(`Exported workspace (${Object.keys(bundle.files).length} files, ${bundle.directories.length} folders).`);
      return true;
    } catch (error) {
      const msg = `Could not export workspace: ${error instanceof Error ? error.message : 'unknown error'}`;
      this.setMessage(msg, true);
      return false;
    }
  }

  async importWorkspaceFromFile(input: HTMLInputElement): Promise<boolean> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      this.setMessage('Import cancelled.');
      return false;
    }
    let parsed: unknown;
    try {
      const text = typeof file.text === 'function'
        ? await file.text()
        : await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = () => reject(reader.error);
            reader.readAsText(file);
          });
      parsed = JSON.parse(text);
    } catch {
      this.setMessage('Could not import workspace: file is not valid JSON.', true);
      return false;
    }
    try {
      const written = await this.vfs.importWorkspace(parsed);
      await this.refresh();
      this.setMessage(`Imported workspace (${written.length} files, ${parsed && typeof parsed === 'object' && Array.isArray((parsed as { directories?: unknown }).directories) ? (parsed as { directories: string[] }).directories.length : 0} folders).`);
      return true;
    } catch (error) {
      const msg = `Could not import workspace: ${error instanceof Error ? error.message : 'unknown error'}`;
      this.setMessage(msg, true);
      return false;
    }
  }

  // ── Helpers ───────────────────────────────────────────────

  private checkCloseMobileSidebar(): void {
    if (window.matchMedia('(max-width: 860px)').matches && this.store.getState().sidebarVisible) {
      this.store.getState().toggleSidebar();
    }
  }

  private highlightActive(filepath: string): void {
    this.tree.querySelectorAll('.tree-item').forEach((item) => {
      const el = item as HTMLElement;
      el.classList.toggle('active', el.dataset.path === filepath);
      el.setAttribute('aria-selected', String(el.dataset.path === filepath));
    });
  }

  private getIcon(filename: string): string {
    const ext = filename.split('.').pop()?.toLowerCase() ?? '';
    const iconMap: Record<string, { color: string; label: string }> = {
      jsx: { color: '#61DAFB', label: 'JSX' },
      tsx: { color: '#3178C6', label: 'TSX' },
      js: { color: '#F7DF1E', label: 'JS' },
      ts: { color: '#3178C6', label: 'TS' },
      html: { color: '#E34F26', label: 'HTML' },
      css: { color: '#1572B6', label: 'CSS' },
      json: { color: '#A8A8A8', label: '{}' },
      py: { color: '#3776AB', label: 'PY' },
      md: { color: '#7B7B7B', label: 'MD' },
    };
    const info = iconMap[ext] ?? { color: 'var(--text-tertiary)', label: 'FILE' };
    return `<svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true"><rect x="2.5" y="1.5" width="10" height="12" rx="1.5" stroke="${info.color}" stroke-width="1.1"/><text x="7.5" y="10.2" text-anchor="middle" font-size="3.8" font-weight="600" fill="${info.color}">${info.label}</text></svg>`;
  }
}
