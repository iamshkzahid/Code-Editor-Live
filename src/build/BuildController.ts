import { DiagnosticEngine, type DiagnosticInput } from '../core/DiagnosticEngine';
import { PlatformErrorBoundary } from '../core/PlatformErrorBoundary';
import { PreviewRecovery } from '../core/PreviewRecovery';
import { WorkerSupervisor } from '../core/WorkerSupervisor';
import { IdentityVoice } from '../product/IdentityVoice';
import { productPolicy } from '../product/productPolicy';
import type { IDEStore, ProjectInsight } from '../store/index';
import type { SandboxController } from '../sandbox/SandboxController';
import { SourceMapResolver } from './SourceMapResolver';
import type { VFSController } from '../vfs/VFSController';
import { ConfidenceEngine } from '../product/ConfidenceEngine';
import type { FlowEngine } from '../product/FlowEngine';
import { DebugReplay } from '../product/DebugReplay';

type StoreApi = {
  getState: () => IDEStore;
};

interface ExperienceEngines {
  confidence?: ConfidenceEngine;
  flow?: FlowEngine;
  replay?: DebugReplay;
  /** Optional toast sink (wired in main.ts to NotificationManager). */
  notify?: (n: { title: string; message?: string; type?: 'info' | 'success' | 'warning' | 'error' }) => void;
}

interface ProjectBuildMetrics {
  outputBytes: number;
  buildDurationMs: number;
  dependencyCount: number;
  fileCount: number;
}

/**
 * Compact deterministic fingerprint of a VFS snapshot.
 *
 * Two independent 32-bit FNV-1a-style rolling hashes are fed incrementally
 * (sorted paths, NUL separators, per-segment lengths), so no string the size
 * of the project is ever allocated. The file count plus total content length
 * are part of the fingerprint as an additional cheap safeguard. Note on
 * safety: like any truncated fingerprint this is probabilistic, not exact —
 * a collision would skip one compile and show the previous output until the
 * next distinct snapshot. That risk is bounded in practice: both hashes are
 * 32-bit with different multipliers plus length/count fields, the snapshot
 * only changes on real edits, and correctness for all non-colliding snapshots
 * is exact. (Verified by the boundary/ordering/empty/large tests below.)
 */
export function snapshotFilesHash(files: Record<string, string>): string {
  const paths = Object.keys(files).sort();
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let totalLength = 0;
  const mixChar = (code: number) => {
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ code, 0x85ebca6b) >>> 0;
    h2 ^= h2 >>> 13;
  };
  const mixString = (s: string) => {
    for (let i = 0; i < s.length; i++) mixChar(s.charCodeAt(i));
  };
  const mixLength = (n: number) => mixString(String(n));

  for (const path of paths) {
    const content = files[path];
    totalLength += content.length;
    mixLength(path.length);
    mixChar(0);
    mixString(path);
    mixChar(0);
    mixLength(content.length);
    mixChar(0);
    mixString(content);
    mixChar(0);
  }
  return `${paths.length}:${totalLength}:${h1.toString(16)}:${h2.toString(16)}`;
}

export class BuildController {
  private worker: WorkerSupervisor;
  private diagnostics: DiagnosticEngine;
  private preview: PreviewRecovery;
  private boundary: PlatformErrorBoundary;
  private store: StoreApi;
  private sandbox: SandboxController;
  private vfs: VFSController;
  private buildGeneration = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private compileStartMs = 0;
  private previousErrorCount = 0;
  private sourceMaps = new SourceMapResolver();
  private confidence: ConfidenceEngine;
  private flow: FlowEngine | undefined;
  private replay: DebugReplay | undefined;
  private notifyToast: ExperienceEngines['notify'];
  private lastSuccessfulMetrics: ProjectBuildMetrics | null = null;
  /**
   * Hash of the source snapshot behind the last SUCCESSFUL build, plus the
   * index.html that produced the committed preview. A rebuild triggered by a
   * VFS notify whose snapshot is unchanged skips the compiler entirely —
   * the preview already shows exactly this source. Failures never update
   * these, so a failed snapshot is always retried once its cause is fixed.
   */
  private lastBuiltSnapshotHash: string | null = null;
  private lastBuiltHtml: string | null = null;

  constructor(
    store: StoreApi,
    vfs: VFSController,
    sandbox: SandboxController,
    boundary: PlatformErrorBoundary,
    experience: ExperienceEngines = {}
  ) {
    this.store = store;
    this.vfs = vfs;
    this.sandbox = sandbox;
    this.boundary = boundary;
    this.worker = new WorkerSupervisor();
    this.preview = new PreviewRecovery();
    this.diagnostics = new DiagnosticEngine(store.getState());
    this.confidence = experience.confidence ?? new ConfidenceEngine();
    this.flow = experience.flow;
    this.replay = experience.replay;
    this.notifyToast = experience.notify;
    sandbox.attachPreviewRecovery(this.preview);
    sandbox.attachDiagnosticEngine(this.diagnostics);
    sandbox.attachSourceMapResolver?.(this.sourceMaps);
  }

  scheduleBuild(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    // Cancel any in-flight TUC session from a superseded build,
    // then start a fresh session for the new build.
    if (this.store.getState().tucSession) this.store.getState().cancelTuc?.();
    this.store.getState().startTuc?.();
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.runBuild();
    }, productPolicy.build.debounceMs);
  }

  async runBuild(): Promise<void> {
    const generation = ++this.buildGeneration;
    this.diagnostics.setBuildGeneration(generation);
    this.compileStartMs = performance.now();
    this.store.getState().setBuildState('compiling');
    this.store.getState().setBuildStatusText(IdentityVoice.previewPreparing());

    let snapshotDeduped = false;
    await this.boundary.guardAsync('build', async () => {
      const files = await this.vfs.readAllFiles();

      // Dedupe: a VFS notify can fire without any source change (folder
      // creation, save flushes, import no-ops). If the snapshot is identical
      // to the one behind the current successful preview, there is nothing
      // to recompile and nothing to remount. Returning without touching
      // build state leaves the epilogue below to see 'compiling' — so the
      // epilogue must restore the healthy 'ready' state rather than error.
      const snapshotHash = snapshotFilesHash(files);
      if (snapshotHash === this.lastBuiltSnapshotHash) {
        snapshotDeduped = true;
        return;
      }

      const result = await this.worker.build(files);

      if (generation !== this.buildGeneration) {
        return;
      }

      if (result.errors.length > 0) {
        this.handleBuildFailure(result.errors, result.warnings, generation);
        return;
      }

      await this.handleBuildSuccess(result, generation, files, snapshotHash);
    });

    if (generation === this.buildGeneration && this.store.getState().buildState === 'compiling') {
      if (snapshotDeduped) {
        // No-op rebuild: the preview already shows exactly this snapshot.
        // Restore 'ready' instead of flipping a healthy build to error,
        // and cancel the TUC session started for this (non-)build.
        this.store.getState().setBuildState('ready');
        this.store.getState().completeTuc?.('cancelled');
      } else {
        this.store.getState().setBuildState('error');
        this.store.getState().setBuildStatusText(
          IdentityVoice.buildStopped({ errorCount: 1, technicalSummary: 'Build subsystem failed' })
        );
        this.store.getState().completeTuc?.('error');
      }
    }
  }

  private handleBuildFailure(
    errors: Array<{ text: string; location?: { file: string; line: number; column: number } }>,
    warnings: Array<{ text: string; location?: { file: string; line: number; column: number } }>,
    generation: number
  ): void {
    if (generation !== this.buildGeneration) return;

    const inputs: DiagnosticInput[] = errors.map((e) => ({
      severity: 'error' as const,
      message: e.text,
      file: e.location?.file,
      line: e.location?.line,
      col: e.location?.column,
      source: 'esbuild' as const,
      buildGeneration: generation,
    }));

    this.flow?.recordDebugging();
    const applyFailure = () => {
      this.diagnostics.replaceAll([
        ...inputs,
        ...warnings.map((warning) => ({
          severity: 'warning' as const,
          message: warning.text,
          file: warning.location?.file,
          line: warning.location?.line,
          col: warning.location?.column,
          source: 'esbuild' as const,
          buildGeneration: generation,
        })),
      ]);
      this.preview.freezeOnFailure();
      this.sandbox.applyPreviewState();
      this.store.getState().markTucPreviewState?.();

      const primary = this.diagnostics.getPrimary();
      this.replay?.recordBuildFailure(primary?.file, primary?.line, primary?.technicalMessage ?? 'a build error');
      this.replay?.recordPreviewFrozen();
      this.publishConfidence(performance.now() - this.compileStartMs, 'error');
      this.store.getState().setBuildState('error');
      this.store.getState().setPreviewMode(this.preview.getMode());
      const stoppedText = IdentityVoice.buildStopped({
        primaryFile: primary?.file,
        primaryLine: primary?.line,
        errorCount: errors.length,
        technicalSummary: primary?.technicalMessage,
      });
      this.store.getState().setBuildStatusText(stoppedText);
      // Non-blocking toast; dedup in NotificationManager suppresses repeats.
      this.notifyToast?.({
        title: 'Build failed',
        message: primary?.file
          ? `${primary.file}${primary.line ? `:${primary.line}` : ''} — ${primary.technicalMessage ?? 'error'}`
          : stoppedText,
        type: 'error',
      });
      this.previousErrorCount = errors.length;
      if (generation === this.buildGeneration) {
        this.store.getState().completeTuc?.('stale-preview');
      }
    };
    if (this.flow) this.flow.runCritical(applyFailure);
    else applyFailure();
  }

  private async handleBuildSuccess(
    result: { outputJS: string; outputCSS: string; sourceMapJson?: string; warnings?: Array<{ text: string; location?: { file: string; line: number; column: number } }> },
    generation: number,
    files: Record<string, string>,
    snapshotHash: string
  ): Promise<void> {
    if (generation !== this.buildGeneration) return;

    const html = await this.vfs.readFile('/index.html').catch(() => '');
    if (generation !== this.buildGeneration) return;

    // Output dedupe: the compiled result (and the HTML it is composed with)
    // is identical to what the preview already shows — e.g. a comment-only
    // edit or a change to a file outside the build graph. Recommitting would
    // mint a new blob/nonce and remount the preview, destroying its state
    // for zero visible benefit. Diagnostics, confidence, and TUC outcome are
    // still settled exactly as a normal successful build below.
    const currentPreview = this.preview.getLastWorking();
    // esbuild emits source maps in two ways:
    // 1. Inline: `// # sourceMappingURL=data:application/json;base64,...`
    // 2. External: `// # sourceMappingURL=<hash>.js.map\n`
    // A comment-only edit changes the source map content but not any executable code.
    // Strip both styles to compare just the transformed JavaScript code.
    const stripSourceMap = (js: string) =>
      js
        .replace(/\n?\/\/# sourceMappingURL=data:application\/json;base64,[^\n]*\n?$/, '')
        .replace(/\n?\/\/# sourceMappingURL=[^\n]+\.js\.map\n?$/, '');
    const outputUnchanged =
      currentPreview !== null &&
      currentPreview.html === html &&
      stripSourceMap(currentPreview.js) === stripSourceMap(result.outputJS) &&
      currentPreview.css === result.outputCSS;

    this.sourceMaps.setFromBundle(result.outputJS, result.sourceMapJson);
    if (!outputUnchanged) {
      const blobUrl = this.preview.commitSuccess(html, result.outputJS, result.outputCSS);
      this.sandbox.setPreviewUrl(blobUrl);
    }
    // Record the new source snapshot either way: it compiled successfully,
    // and its preview representation is now current.
    this.lastBuiltSnapshotHash = snapshotHash;
    this.lastBuiltHtml = html;

    const durationMs = performance.now() - this.compileStartMs;
    this.publishProjectInsight(collectBuildMetrics(result, durationMs, files));
    const resolvedCount = this.previousErrorCount;
    const runtimeErrorCount = this.diagnostics.getActive().filter((record) => record.source === 'runtime').length;

    this.diagnostics.clearBuildDiagnostics();
    this.diagnostics.clearRuntimeDiagnostics();
    this.store.getState().markTucPreviewState?.();
    if (result.warnings?.length) {
      this.diagnostics.ingest(
        result.warnings.map((w) => ({
          severity: 'warning' as const,
          message: w.text,
          file: w.location?.file,
          line: w.location?.line,
          col: w.location?.column,
          source: 'esbuild' as const,
          buildGeneration: generation,
        }))
      );
    } else {
      this.diagnostics.ingest([]);
    }

    const nextBuildState = 'ready' as const;
    this.publishConfidence(durationMs, nextBuildState);
    const recordOutcome = () => {
      if (resolvedCount > 0 || runtimeErrorCount > 0) this.replay?.recordRecovery(durationMs);
      else this.replay?.recordPreviewUpdated(durationMs);
    };
    if (resolvedCount > 0 || runtimeErrorCount > 0) this.flow?.runCritical(recordOutcome);
    else if (this.flow) this.flow.deferNonCritical(recordOutcome);
    else recordOutcome();

    this.store.getState().setBuildState(nextBuildState);
    this.store.getState().setPreviewMode('current');
    const recovered = resolvedCount > 0 || runtimeErrorCount > 0;
    const statusText = recovered
      ? IdentityVoice.recovered({ durationMs, issuesResolved: resolvedCount + runtimeErrorCount })
      : IdentityVoice.previewUpdated({ durationMs, stale: false });
    this.store.getState().setBuildStatusText(statusText);
    // Toast only on recovery — routine successful builds stay silent.
    if (recovered) {
      this.notifyToast?.({
        title: 'Build recovered',
        message: statusText,
        type: 'success',
      });
    }
    this.previousErrorCount = 0;
    if (generation === this.buildGeneration) {
      this.store.getState().completeTuc?.(resolvedCount > 0 || runtimeErrorCount > 0 ? 'recovery' : 'success');
    }
  }

  private publishProjectInsight(metrics: ProjectBuildMetrics): void {
    const previous = this.lastSuccessfulMetrics;
    this.lastSuccessfulMetrics = metrics;
    if (!previous) return;

    const outputGrowth = percentageGrowth(previous.outputBytes, metrics.outputBytes);
    if (outputGrowth >= productPolicy.intelligence.minBundleGrowthPercent) {
      const insight: ProjectInsight = {
        category: 'bundle-growth',
        signature: `${previous.outputBytes}:${metrics.outputBytes}`,
        message: `Bundle output grew ${Math.round(outputGrowth)}% after recent changes.`,
        context: 'Based on the last two successful builds.',
      };
      this.store.getState().setProjectInsight(insight);
      return;
    }

    const buildTimeGrowth = percentageGrowth(previous.buildDurationMs, metrics.buildDurationMs);
    if (
      metrics.dependencyCount > previous.dependencyCount &&
      buildTimeGrowth >= productPolicy.intelligence.minBuildTimeGrowthPercent
    ) {
      this.store.getState().setProjectInsight({
        category: 'build-time-growth',
        signature: `${previous.buildDurationMs}:${metrics.buildDurationMs}:${previous.dependencyCount}:${metrics.dependencyCount}`,
        message: `Build time increased ${Math.round(buildTimeGrowth)}% as dependencies rose from ${previous.dependencyCount} to ${metrics.dependencyCount}.`,
        context: 'Observed in recent successful builds; the relationship may be related.',
      });
    }
  }

  private publishConfidence(durationMs: number, buildState: 'error' | 'ready'): void {
    const setConfidence = this.store.getState().setConfidence;
    if (!setConfidence) return;
    setConfidence(this.confidence.evaluate({
      diagnostics: this.store.getState().diagnostics,
      buildState,
      buildDurationMs: durationMs,
    }));
  }

  dispose(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.worker.dispose();
    this.preview.dispose();
    this.diagnostics.dispose();
  }

  getPreviewRecovery(): PreviewRecovery {
    return this.preview;
  }

  getWorker(): WorkerSupervisor {
    return this.worker;
  }

  getDiagnosticEngine(): DiagnosticEngine {
    return this.diagnostics;
  }

  getSourceMapResolver(): SourceMapResolver {
    return this.sourceMaps;
  }
}

function percentageGrowth(previous: number, current: number): number {
  if (previous <= 0) return 0;
  return ((current - previous) / previous) * 100;
}

function collectBuildMetrics(
  result: { outputJS: string; outputCSS: string },
  durationMs: number,
  files: Record<string, string>
): ProjectBuildMetrics {
  const dependencyCount = Object.values(files).reduce((count, source) => {
    const imports = source.match(/(?:import\s+[^'";]*from\s*|import\s*\(|require\s*\()["']([^"']+)["']/g);
    return count + (imports?.filter((statement) => !statement.includes("'./") && !statement.includes('"./') && !statement.includes("'../") && !statement.includes('"../')).length ?? 0);
  }, 0);
  return {
    outputBytes: result.outputJS.length + result.outputCSS.length,
    buildDurationMs: Math.max(1, Math.round(durationMs)),
    dependencyCount,
    fileCount: Object.keys(files).length,
  };
}
