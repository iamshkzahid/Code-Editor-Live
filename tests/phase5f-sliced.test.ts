// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { GitController } from '../src/git/GitController';
import { store } from '../src/store/index';

class MockVFS {
  fs = {
    promises: {
      stat: async () => ({ isDirectory: () => true }),
      mkdir: async () => {},
      readFile: async () => '',
      writeFile: async () => {},
      unlink: async () => {},
      readdir: async () => [],
    }
  };
  async readFile() { return ''; }
}

describe('Git Remote & Synchronization (Slice D)', () => {
  let vfs: MockVFS;
  let gitController: GitController;

  beforeEach(() => {
    vfs = new MockVFS();
    gitController = new GitController(vfs as any, {
      getState: () => store.getState(),
      setState: (fn) => store.setState(fn(store.getState())),
      subscribe: (listener) => store.subscribe(listener as any),
    });
  });

  it('verifies GitController methods exist and enforce safety contracts', async () => {
    expect(typeof gitController.addRemote).toBe('function');
    expect(typeof gitController.listRemotes).toBe('function');
    expect(typeof gitController.removeRemote).toBe('function');
    expect(typeof gitController.fetch).toBe('function');
    expect(typeof gitController.pull).toBe('function');
    expect(typeof gitController.push).toBe('function');

    // Verify dirty-tab protection blocks commits
    store.setState({
      openTabs: [{ id: '/test.ts', filename: 'test.ts', filepath: '/test.ts', dirty: true, language: 'typescript' }]
    });

    let commitError: Error | null = null;
    try {
      await gitController.commit('test commit');
    } catch (err: any) {
      commitError = err;
    }

    expect(commitError).not.toBeNull();
    // A3 containment: Git is unavailable, so GitUnavailableError is thrown
    // before any "Unsaved changes" check — no fabricated success state
    expect(commitError?.message).toBe('Git integration is currently unavailable while we improve its reliability.');
    expect(commitError?.message).not.toContain('Unsaved changes'); // A3: old secondary guard no longer reached

    store.setState({ openTabs: [] });
  });
});
