// Phase 5D — Incremental build dedupe verification
// Tests that the build controller avoids redundant work when:
// (1) source snapshot is unchanged (VFS no-op notifies), and
// (2) compiled output is unchanged (comment-only edits preserve preview state).
import { vi, describe, it, beforeEach, afterEach, expect } from 'vitest';
import { BuildController, snapshotFilesHash } from '../src/build/BuildController';
import { WorkerSupervisor } from '../src/core/WorkerSupervisor';


class MockWorker {
  addEventListener() {}
  removeEventListener() {}
  postMessage() {}
  terminate() {}
}
vi.stubGlobal('Worker', MockWorker as unknown as typeof Worker);

const HTML = '<html><h1>PROBE</h1></html>';

function makeStore() {
  const state: any = {
    projectInsight: null,
    dismissedInsight: null,
    setProjectInsight: vi.fn(),
    setBuildState: vi.fn((next: string) => { state.buildState = next; }),
    setBuildStatusText: vi.fn(),
    markTucPreviewState: vi.fn(),
    completeTuc: vi.fn(),
    setPreviewMode: vi.fn(),
    setConfidence: vi.fn(),
    setDiagnostics: vi.fn(),
    startTuc: vi.fn(),
    cancelTuc: vi.fn(),
    diagnostics: [],
    buildState: 'idle',
    tucSession: null,
  };
  return { getState: () => state, setState: vi.fn() } as any;
}

function makeVfs(files: Record<string, string>) {
  return {
    readAllFiles: vi.fn().mockResolvedValue(files),
    readFile: vi.fn().mockResolvedValue(HTML),
  } as any;
}

function makeSandbox() {
  return {
    attachPreviewRecovery: vi.fn(),
    attachDiagnosticEngine: vi.fn(),
    attachSourceMapResolver: vi.fn(),
    applyPreviewState: vi.fn(),
    setPreviewUrl: vi.fn(),
  } as any;
}

function makeBoundary() {
  return { guardAsync: (_n: string, fn: () => Promise<void>) => fn() } as any;
}

describe('BuildController snapshot dedupe', () => {
  let buildSpy: any;

  beforeEach(() => {
    buildSpy = vi.spyOn(WorkerSupervisor.prototype, 'build');
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('skips compilation when source snapshot hash unchanged', async () => {
    buildSpy.mockResolvedValue({ errors: [], warnings: [], outputJS: 'js_v1', outputCSS: 'css_v1' });
    const c = new BuildController(makeStore(), makeVfs({ '/main.jsx': '// same' }), makeSandbox(), makeBoundary());
    try {
      await c.runBuild();
      expect(buildSpy).toHaveBeenCalledTimes(1);
      await c.runBuild();
      expect(buildSpy).toHaveBeenCalledTimes(1); // deduped — no second compile
    } finally { c.dispose(); }
  });

  it('skips preview remount when compile succeeds but output unchanged', async () => {
    const files = { '/main.jsx': '// comment only change' };
    buildSpy.mockResolvedValue({ errors: [], warnings: [], outputJS: 'js_v1', outputCSS: 'css_v1' });
    const sandbox = makeSandbox();
    const c = new BuildController(makeStore(), makeVfs(files), sandbox, makeBoundary());
    try {
      await c.runBuild();
      expect(sandbox.setPreviewUrl).toHaveBeenCalledTimes(1);
      // Same files -> snapshot dedupe (no compile at all, covered above). To exercise
      // the output-dedupe branch we need a *different* snapshot compiling to the
      // *same* output. Simulate by resetting the snapshot hash, then rebuilding.
      (c as any).lastBuiltSnapshotHash = 'stale';
      await c.runBuild();
      expect(buildSpy).toHaveBeenCalledTimes(2); // compiled again
      expect(sandbox.setPreviewUrl).toHaveBeenCalledTimes(1); // but did NOT remount
    } finally { c.dispose(); }
  });

  
  it('skips remount when JS differs only by external source map URL', async () => {
    const sandbox = makeSandbox();
    const c = new BuildController(makeStore(), makeVfs({ '/main.jsx': '// probe' }), sandbox, makeBoundary());
    try {
      const code = 'console.log(1);';
      buildSpy.mockResolvedValueOnce({ errors: [], warnings: [], outputJS: code + '\n//# sourceMappingURL=abc.js.map', outputCSS: '' });
      await c.runBuild();
      expect(sandbox.setPreviewUrl).toHaveBeenCalledTimes(1);
      // New snapshot, same code+external map -> output unchanged
      (c as any).lastBuiltSnapshotHash = 'stale';
      buildSpy.mockResolvedValueOnce({ errors: [], warnings: [], outputJS: code + '\n//# sourceMappingURL=def.js.map', outputCSS: '' });
      await c.runBuild();
      expect(buildSpy).toHaveBeenCalledTimes(2); // compiled (snapshot changed)
      expect(sandbox.setPreviewUrl).toHaveBeenCalledTimes(1); // BUT did NOT remount (output identical)
    } finally { c.dispose(); }
  });
it('skips remount when JS differs only by inline source-map comment', async () => {
    const sandbox = makeSandbox();
    const c = new BuildController(makeStore(), makeVfs({ '/main.jsx': '// probe v1' }), sandbox, makeBoundary());
    try {
      const code = 'console.log(1);';
      const mapA = '\n//# sourceMappingURL=data:application/json;base64,AAA';
      const mapB = '\n//# sourceMappingURL=data:application/json;base64,BBBdifferent';
      buildSpy.mockResolvedValueOnce({ errors: [], warnings: [], outputJS: code + mapA, outputCSS: '' });
      await c.runBuild();
      expect(sandbox.setPreviewUrl).toHaveBeenCalledTimes(1);
      // New snapshot (hash reset), same executable code, different inline map.
      (c as any).lastBuiltSnapshotHash = 'stale';
      buildSpy.mockResolvedValueOnce({ errors: [], warnings: [], outputJS: code + mapB, outputCSS: '' });
      await c.runBuild();
      expect(buildSpy).toHaveBeenCalledTimes(2);
      expect(sandbox.setPreviewUrl).toHaveBeenCalledTimes(1); // still no remount
    } finally { c.dispose(); }
  });

  it('compiles and remounts when source changes', async () => {
    buildSpy.mockResolvedValue({ errors: [], warnings: [], outputJS: 'js_v2', outputCSS: 'css_v2' });
    const sandbox = makeSandbox();
    const c = new BuildController(makeStore(), makeVfs({ '/main.jsx': 'const x = 42;' }), sandbox, makeBoundary());
    try {
      await c.runBuild();
      expect(sandbox.setPreviewUrl).toHaveBeenCalledTimes(1);
    } finally { c.dispose(); }
  });

  it('compiles and remounts after failure (failure not cached)', async () => {
    buildSpy
      .mockResolvedValueOnce({ errors: [{ text: 'unexpected token' }], warnings: [] })
      .mockResolvedValue({ errors: [], warnings: [], outputJS: 'js_v1', outputCSS: 'css_v1' });
    const sandbox = makeSandbox();
    const c = new BuildController(makeStore(), makeVfs({ '/main.jsx': 'syntax error' }), sandbox, makeBoundary());
    try {
      await c.runBuild();
      expect(sandbox.setPreviewUrl).not.toHaveBeenCalled();
      await c.runBuild(); // same snapshot, but failure was not recorded -> must retry
      expect(buildSpy).toHaveBeenCalledTimes(2);
      expect(sandbox.setPreviewUrl).toHaveBeenCalledTimes(1);
    } finally { c.dispose(); }
  });

  it('rapid successive identical snapshots compile once', async () => {
    buildSpy.mockResolvedValue({ errors: [], warnings: [], outputJS: 'js', outputCSS: '' });
    const c = new BuildController(makeStore(), makeVfs({ '/main.jsx': 'v3' }), makeSandbox(), makeBoundary());
    try {
      await c.runBuild();
      await c.runBuild();
      await c.runBuild();
      expect(buildSpy).toHaveBeenCalledTimes(1);
      expect(snapshotFilesHash({ '/main.jsx': 'v3' })).toBe(snapshotFilesHash({ '/main.jsx': 'v3' }));
      expect(snapshotFilesHash({ '/main.jsx': 'v3' })).not.toBe(snapshotFilesHash({ '/main.jsx': 'v4' }));
    } finally { c.dispose(); }
  });

  it('snapshot-deduped rebuild settles to ready, never error', async () => {
    const store = makeStore();
    buildSpy.mockResolvedValue({ errors: [], warnings: [], outputJS: 'js_v1', outputCSS: '' });
    const c = new BuildController(store, makeVfs({ '/main.jsx': '// same' }), makeSandbox(), makeBoundary());
    try {
      await c.runBuild();
      // Reset the build-state mock history: the no-op rebuild must not leave
      // 'compiling' -> 'error' behind (that would mark a healthy preview failed).
      const setBuildState = store.getState().setBuildState as any;
      setBuildState.mockClear();
      await c.runBuild();
      const calls = setBuildState.mock.calls.map((call: any[]) => call[0]);
      expect(calls).not.toContain('error');
      expect(calls[calls.length - 1]).toBe('ready');
    } finally { c.dispose(); }
  });
});

// ============================================================
// Phase 5D — Source-map regression test
// ============================================================
describe('Source-map regression: diagnostic mapping after comment edit', () => {
  let buildSpy: any;

  beforeEach(() => {
    buildSpy = vi.spyOn(WorkerSupervisor.prototype, 'build');
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /**
   * Regression test: When a comment is added before executable code:
   * 1. Build succeeds (output dedupe preserves preview)
   * 2. A runtime error is triggered
   * 3. The diagnostic must map to the correct CURRENT source location
   *
   * This verifies that SourceMapResolver receives the updated bundle
   * with the new source map, not the stale one from a previous build.
   */
  it('diagnostics map to correct source after source-map changes from comment-only edit', async () => {
    // Real inline source maps so SourceMapResolver actually decodes them.
    // js1: generated line 1 -> /main.jsx line 1 ("AAAA" = all-zero deltas)
    // js2: same executable code after a comment line is prepended:
    //      generated line 1 -> /main.jsx line 2 ("AACA" = sourceLine delta +1)
    const encode = (mappings: string) =>
      Buffer.from(JSON.stringify({ version: 3, sources: ['/main.jsx'], names: [], mappings })).toString('base64');
    const code = 'console.log(1);';
    const js1 = `${code}\n//# sourceMappingURL=data:application/json;base64,${encode('AAAA')}`;
    const js2 = `${code}\n//# sourceMappingURL=data:application/json;base64,${encode('AACA')}`;

    const sandbox = makeSandbox();
    const c = new BuildController(makeStore(), makeVfs({ '/main.jsx': 'import add from "./app.js";' }), sandbox, makeBoundary());

    try {
      // First build establishes preview
      buildSpy.mockResolvedValueOnce({ errors: [], warnings: [], outputJS: js1, outputCSS: '' });
      await c.runBuild();
      expect(sandbox.setPreviewUrl).toHaveBeenCalledTimes(1);
      expect(c.getSourceMapResolver().hasSourceMap()).toBe(true);
      expect(c.getSourceMapResolver().resolve(1, 0)).toMatchObject({ resolved: true, line: 1 });

      // Simulate source-map update (same output, different map - comment edit scenario)
      (c as any).lastBuiltSnapshotHash = 'stale';
      buildSpy.mockResolvedValueOnce({ errors: [], warnings: [], outputJS: js2, outputCSS: '' });
      await c.runBuild();
      // Output unchanged -> no remount, preview state preserved
      expect(sandbox.setPreviewUrl).toHaveBeenCalledTimes(1);

      // SourceMapResolver must now reflect the NEW map (line 2), not the stale one.
      const resolver = c.getSourceMapResolver();
      expect(resolver.hasSourceMap()).toBe(true);
      expect(resolver.resolve(1, 0)).toMatchObject({ resolved: true, line: 2, file: '/main.jsx' });
    } finally {
      c.dispose();
    }
  });
});

// ============================================================
// Phase 5D — snapshotFilesHash() edge case tests
// ============================================================
describe('snapshotFilesHash edge cases', () => {
  it('different paths with identical contents produce different hashes', () => {
    const hash1 = snapshotFilesHash({ '/a.jsx': 'x', '/b.jsx': 'y' });
    const hash2 = snapshotFilesHash({ '/c.jsx': 'x', '/d.jsx': 'y' });
    expect(hash1).not.toBe(hash2);
  });

  it('different contents with identical lengths produce different hashes', () => {
    const hash1 = snapshotFilesHash({ '/main.jsx': 'aa' });
    const hash2 = snapshotFilesHash({ '/main.jsx': 'bb' });
    expect(hash1).not.toBe(hash2);
  });

  it('file ordering differences do not affect hash (deterministic sort)', () => {
    const hash = snapshotFilesHash({
      '/z.jsx': 'c',
      '/a.jsx': 'b',
      '/m.jsx': 'a',
    });
    // Hash depends on sorted keys, not insertion order
    const hashReorder = snapshotFilesHash({
      '/m.jsx': 'a',
      '/z.jsx': 'c',
      '/a.jsx': 'b',
    });
    expect(hash).toBe(hashReorder);
  });

  it('empty project produces deterministic hash', () => {
    const hash = snapshotFilesHash({});
    expect(hash).toBeDefined();
    expect(typeof hash).toBe('string');
    expect(snapshotFilesHash({})).toBe(hash);
  });

  it('segment-boundary collision between path and content is avoided', () => {
    // Path/content boundary shifting must not collapse to the same fingerprint.
    expect(snapshotFilesHash({ '/ab': 'c' })).not.toBe(snapshotFilesHash({ '/a': 'bc' }));
  });

  it('large project snapshot is compact and fast', () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 200; i++) files[`/src/file${i}.jsx`] = 'x'.repeat(5000);
    const started = performance.now();
    const hash = snapshotFilesHash(files);
    const elapsed = performance.now() - started;
    // Fingerprint stays tiny regardless of project size (no full-content string).
    expect(hash.length).toBeLessThan(40);
    expect(elapsed).toBeLessThan(250);
    // A single-character change deep in the snapshot changes the fingerprint.
    files['/src/file199.jsx'] = 'x'.repeat(4999) + 'y';
    expect(snapshotFilesHash(files)).not.toBe(hash);
  });
});
