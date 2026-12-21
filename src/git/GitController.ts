/**
 * Code Editor Live — Git Controller (CONTAINED, A3)
 * Git integration is temporarily suspended. All operations refuse rather than
 * presenting fabricated diffs, branch names, author identities, or success.
 * The implementation is preserved for Phase 5F Slice C, not deleted.
 */
import git from 'isomorphic-git';
import http from 'isomorphic-git/http/web';
import type { VFSController } from '../vfs/VFSController';
import type { IDEStore } from '../store/index';
import { GIT_UNAVAILABLE_MESSAGE } from '../store/index';

export interface GitStatus {
  branch: string;
  changedFiles: {
    path: string;
    status: 'modified' | 'added' | 'deleted' | 'untracked';
  }[];
  isInitialized: boolean;
}

export class GitUnavailableError extends Error {
  constructor() {
    super(GIT_UNAVAILABLE_MESSAGE);
    this.name = 'GitUnavailableError';
  }
}

export class GitController {
  private fs: any;
  private dir = '/';

  constructor(
    private readonly vfs: VFSController,
    private readonly store: { 
    getState: () => IDEStore; 
    setState: (fn: (s: IDEStore) => Partial<IDEStore>) => void; 
    subscribe: (listener: (state: IDEStore, previous: IDEStore) => void) => () => void 
  }
  ) {
    this.fs = (this.vfs as any).fs;
  }

  private refuse(): never {
    throw new GitUnavailableError();
  }

  async initRepository(): Promise<void> { this.refuse(); }

  async updateStatus(): Promise<GitStatus> {
    return { branch: '', changedFiles: [], isInitialized: false };
  }

  async stageFile(_path: string): Promise<void> { this.refuse(); }
  async commit(_message: string): Promise<void> { this.refuse(); }
  async getDiff(_path: string): Promise<string> { this.refuse(); }

  // Remote operations — refused while contained; no credential prompt reachable
  async listRemotes(): Promise<Array<{name: string, url: string}>> { this.refuse(); }
  async addRemote(_name: string, _url: string): Promise<void> { this.refuse(); }
  async removeRemote(_name: string): Promise<void> { this.refuse(); }
  async fetch(_remote: string = 'origin', _auth?: { username: string; password: string }): Promise<void> { this.refuse(); }
  async pull(_remote: string = 'origin', _auth?: { username: string; password: string }): Promise<void> { this.refuse(); }
  async push(_remote: string = 'origin', _auth?: { username: string; password: string }): Promise<void> { this.refuse(); }

  private async getCurrentBranch(): Promise<string> { this.refuse(); }
}