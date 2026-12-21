/**
 * Code Editor Live V3.0 — Virtual Filesystem Controller
 * IndexedDB-backed filesystem using LightningFS.
 */
import LightningFS from '@isomorphic-git/lightning-fs';

type ChangeCallback = () => void;

export interface WorkspaceExport {
  format: 'code-editor-live-workspace';
  version: 1;
  exportedAt: string;
  files: Record<string, string>;
  /** Explicit directory paths preserve empty folders across export/import. */
  directories: string[];
}

export class VFSController {
  private fs!: LightningFS;
  private pfs!: LightningFS.PromisifiedFS;
  private listeners: ChangeCallback[] = [];

  async init(): Promise<void> {
    this.fs = new LightningFS('cel-fs-v3');
    this.pfs = this.fs.promises;
    // Ensure root directories exist
    await this.ensureDir('/');
  }

  private async ensureDir(path: string): Promise<void> {
    if (path === '/') return;
    const parts = path.split('/').filter(Boolean);
    let current = '';
    for (const part of parts) {
      current += `/${part}`;
      try {
        const stat = await this.pfs.stat(current);
        if (!stat.isDirectory()) throw new Error(`Not a directory: ${current}`);
      } catch {
        await this.pfs.mkdir(current);
      }
    }
  }

  async readFile(path: string): Promise<string> {
    const data = await this.pfs.readFile(path, { encoding: 'utf8' });
    return data as string;
  }

  async writeFile(path: string, content: string): Promise<void> {
    this.validateFilePath(path);
    // Ensure parent directories exist
    const parts = path.split('/').filter(Boolean);
    let current = '';
    for (let i = 0; i < parts.length - 1; i++) {
      current += '/' + parts[i];
      await this.ensureDir(current);
    }
    await this.pfs.writeFile(path, content, 'utf8');
    this.notifyChange();
  }

  async createDirectory(path: string): Promise<void> {
    this.validateFilePath(path);
    // ensureDir already no-ops when the directory exists; surface changes
    // through the same notify pipeline as file operations.
    await this.ensureDir(path);
    this.notifyChange();
  }

  async createFile(path: string, content = ''): Promise<void> {
    this.validateFilePath(path);
    if (await this.fileExists(path)) {
      throw new Error(`File already exists: ${path}`);
    }
    await this.writeFile(path, content);
  }

  async deleteFile(path: string): Promise<void> {
    this.validateFilePath(path);
    await this.pfs.unlink(path);
    this.notifyChange();
  }

  async deleteDirectory(path: string): Promise<void> {
    this.validateFilePath(path);
    const entries = await this.pfs.readdir(path);
    if (entries.length > 0) throw new Error(`Directory is not empty: ${path}`);
    await this.pfs.rmdir(path);
    this.notifyChange();
  }

  async renameFile(oldPath: string, newPath: string): Promise<void> {
    this.validateFilePath(oldPath);
    this.validateFilePath(newPath);
    if (await this.fileExists(newPath)) {
      throw new Error(`File already exists: ${newPath}`);
    }
    const content = await this.readFile(oldPath);
    await this.writeFile(newPath, content);
    await this.deleteFile(oldPath);
  }

  async renameDirectory(oldPath: string, newPath: string): Promise<void> {
    this.validateFilePath(oldPath);
    this.validateFilePath(newPath);
    if (await this.fileExists(newPath)) {
      throw new Error(`Path already exists: ${newPath}`);
    }
    const parent = newPath.slice(0, newPath.lastIndexOf('/')) || '/';
    await this.ensureDir(parent);
    await this.pfs.rename(oldPath, newPath);
    this.notifyChange();
  }

  private validateFilePath(path: string): void {
    if (!path.startsWith('/')) throw new Error('File path must be absolute');
    const parts = path.split('/').filter(Boolean);
    if (parts.length === 0 || parts.some((part) => part === '.' || part === '..' || part.trim() === '')) {
      throw new Error(`Invalid path: ${path}`);
    }
  }

  async listFiles(dir: string): Promise<string[]> {
    const result: string[] = [];
    await this.walkDir(dir, result);
    return result.sort();
  }

  private async walkDir(dir: string, result: string[]): Promise<void> {
    let entries: string[];
    try {
      entries = (await this.pfs.readdir(dir)) as string[];
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = dir === '/' ? `/${entry}` : `${dir}/${entry}`;
      try {
        const stat = await this.pfs.stat(fullPath);
        if (stat.isDirectory()) {
          await this.walkDir(fullPath, result);
        } else {
          result.push(fullPath);
        }
      } catch { /* skip inaccessible */ }
    }
  }

  async listDirectories(dir: string): Promise<string[]> {
    const result: string[] = [];
    await this.walkDirectories(dir, result);
    return result.sort();
  }

  private async walkDirectories(dir: string, result: string[]): Promise<void> {
    let entries: string[];
    try {
      entries = (await this.pfs.readdir(dir)) as string[];
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = dir === '/' ? `/${entry}` : `${dir}/${entry}`;
      try {
        const stat = await this.pfs.stat(fullPath);
        if (stat.isDirectory()) {
          result.push(fullPath);
          await this.walkDirectories(fullPath, result);
        }
      } catch { /* skip inaccessible */ }
    }
  }

  private async listDirectoryPaths(): Promise<string[]> {
    return this.listDirectories('/');
  }

  async readAllFiles(): Promise<Record<string, string>> {
    const files = await this.listFiles('/');
    const result: Record<string, string> = {};
    for (const file of files) {
      try {
        result[file] = await this.readFile(file);
      } catch { /* skip unreadable */ }
    }
    return result;
  }

  /** Serialize the whole workspace for backup/share (see WorkspaceExport). */
  async exportWorkspace(exportedAt: Date = new Date()): Promise<WorkspaceExport> {
    return {
      format: 'code-editor-live-workspace',
      version: 1,
      exportedAt: exportedAt.toISOString(),
      files: await this.readAllFiles(),
      directories: await this.listDirectoryPaths(),
    };
  }

  /**
   * Restore a workspace export. Every path and content value is validated
   * BEFORE any write, so a malformed bundle can never partially restore.
   * Existing files with the same path are overwritten (import = restore);
   * files not present in the bundle are left untouched.
   */
  async importWorkspace(bundle: unknown): Promise<string[]> {
    if (!bundle || typeof bundle !== 'object') throw new Error('Invalid workspace file: expected a JSON object');
    const candidate = bundle as Partial<WorkspaceExport>;
    if (candidate.format !== 'code-editor-live-workspace') throw new Error('Invalid workspace file: not a Code Editor Live workspace export');
    if (candidate.version !== 1) throw new Error(`Unsupported workspace export version: ${String(candidate.version)}`);
    if (!candidate.files || typeof candidate.files !== 'object' || Array.isArray(candidate.files)) {
      throw new Error('Invalid workspace file: missing files map');
    }
    const entries = Object.entries(candidate.files);
    const directories = candidate.directories === undefined ? [] : candidate.directories;
    if (!Array.isArray(directories) || directories.some((path) => typeof path !== 'string')) {
      throw new Error('Invalid workspace file: directories must be a path array');
    }
    for (const path of directories) {
      this.validateFilePath(path);
    }
    for (const [path, content] of entries) {
      this.validateFilePath(path);
      if (typeof content !== 'string') throw new Error(`Invalid workspace file: content for ${path} must be text`);
    }
    const written: string[] = [];
    for (const path of directories.sort((a, b) => a.split('/').length - b.split('/').length)) {
      await this.ensureDir(path);
    }
    for (const [path, content] of entries) {
      await this.writeFile(path, content);
      written.push(path);
    }
    this.notifyChange();
    return written.sort();
  }

  async fileExists(path: string): Promise<boolean> {
    try {
      await this.pfs.stat(path);
      return true;
    } catch {
      return false;
    }
  }

  onChange(callback: ChangeCallback): void {
    this.listeners.push(callback);
  }

  private notifyChange(): void {
    for (const cb of this.listeners) {
      try { cb(); } catch { /* listener error — silent */ }
    }
  }
}
