// @vitest-environment jsdom
/**
 * Guided recovery (Priority 1 slice): explainDiagnostic must now produce
 * ordered, concrete recoverySteps for every diagnostic class — including
 * the generic fallback — and the ProblemsPanel must render them.
 * Steps stay evidence-bound: they reference the reported location and the
 * concrete token the compiler named, never a fabricated fix.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { explainDiagnostic, type ExplainedDiagnostic } from '../src/product/Explainability';
import { DiagnosticEngine, type DiagnosticRecord } from '../src/core/DiagnosticEngine';
import { ProblemsPanel } from '../src/console/ProblemsPanel';

function record(overrides: Partial<DiagnosticRecord> & { message: string }): DiagnosticRecord {
  return {
    id: 'diag-recovery',
    hash: 'hash',
    severity: 'error',
    technicalMessage: overrides.message,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    source: 'esbuild',
    ...overrides,
  };
}

describe('guided recovery steps (Explainability)', () => {
  it('missing closing bracket: steps name the expected token', () => {
    const explained: ExplainedDiagnostic = explainDiagnostic(
      record({ message: 'Expected ")" but found ";"', file: '/main.jsx', line: 6 })
    );
    expect(explained.recoverySteps).toHaveLength(3);
    expect(explained.recoverySteps[0]).toContain('Open');
    expect(explained.recoverySteps.join(' ')).toContain(')');
    expect(explained.recoverySteps[2]).toContain('save to rebuild');
    expect(explained.confidence).toBe('high');
  });

  it('missing module: steps name the unresolved module exactly', () => {
    const explained = explainDiagnostic(
      record({ message: 'Could not resolve "./nope"', file: '/main.jsx', line: 1 })
    );
    expect(explained.recoverySteps).toHaveLength(3);
    expect(explained.recoverySteps[1]).toContain('./nope');
    expect(explained.recoverySteps[1]).toContain('Explorer');
  });

  it('missing export: steps name the missing symbol', () => {
    const explained = explainDiagnostic(
      record({
        message: 'No matching export in "./e.jsx" for import "nope"',
        file: '/main.jsx',
        line: 1,
      })
    );
    expect(explained.recoverySteps).toHaveLength(3);
    expect(explained.recoverySteps[1]).toContain('nope');
  });

  it('unterminated construct: steps point at the unmatched quote', () => {
    const explained = explainDiagnostic(
      record({ message: 'Unterminated string literal', file: '/main.jsx', line: 6 })
    );
    expect(explained.recoverySteps).toHaveLength(3);
    expect(explained.recoverySteps[1]).toContain('quote');
  });

  it('runtime undefined: steps guide tracing the value backwards', () => {
    const explained = explainDiagnostic(
      record({
        message: "Cannot read properties of undefined (reading 'id')",
        source: 'runtime',
        file: '/main.jsx',
        line: 12,
      })
    );
    expect(explained.recoverySteps).toHaveLength(3);
    expect(explained.recoverySteps[1]).toContain('undefined');
    expect(explained.recoverySteps[2]).toContain('Guard');
  });

  it('unexpected token / syntax error: steps point just above the location', () => {
    const unexpected = explainDiagnostic(record({ message: 'Unexpected token' }));
    expect(unexpected.recoverySteps).toHaveLength(3);
    expect(unexpected.recoverySteps[1]).toContain('before');
    const syntax = explainDiagnostic(record({ message: 'Syntax error: ; expected' }));
    expect(syntax.recoverySteps[1]).toContain('above it');
  });

  it('generic fallback: still returns three concrete steps, never empty', () => {
    const explained = explainDiagnostic(record({ message: 'Something went wrong internally' }));
    expect(explained.confidence).toBe('low');
    expect(explained.recoverySteps).toHaveLength(3);
    expect(explained.recoverySteps[2]).toContain('smallest');
  });

  it('every pattern yields non-empty steps ending in a rebuild check', () => {
    const cases = [
      'Expected ")" but found ";"',
      'Unexpected token',
      'Unterminated string literal',
      'Could not resolve "./x"',
      'No matching export in "./e" for import "y"',
      "Cannot read properties of undefined (reading 'x')",
      'Syntax error while parsing',
      'Totally unknown compiler complaint',
    ];
    for (const message of cases) {
      const explained = explainDiagnostic(record({ message }));
      expect(explained.recoverySteps.length, message).toBeGreaterThanOrEqual(3);
      expect(explained.recoverySteps[0], message).toContain('Open');
      expect(explained.recoverySteps[explained.recoverySteps.length - 1], message).toContain(
        'save',
      );
    }
  });
});

describe('guided recovery in the Problems panel', () => {
  let root: HTMLElement;
  let engine: DiagnosticEngine;

  beforeEach(() => {
    document.body.innerHTML = '<div id="problems-root"></div>';
    root = document.getElementById('problems-root')!;
    engine = new DiagnosticEngine({
      setDiagnostics: () => {},
    } as never);
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  function makeStore() {
    const state = {
      openTabs: [{ id: 't1', filepath: '/main.jsx' }],
      activeTabId: 't1',
      panelTab: 'problems' as const,
    };
    return {
      getState: () => state,
      subscribe: () => () => {},
    };
  }

  it('renders the recovery steps as an ordered list tied to the card heading', async () => {
    engine.ingest([{
      message: 'Expected ")" but found ";"',
      severity: 'error',
      source: 'esbuild',
      file: '/main.jsx',
      line: 6,
      col: 24,
    }]);

    const editor = {
      getCurrentFile: () => '/main.jsx',
      jumpToLine: vi.fn(),
    } as never;
    const tabs = { openFile: vi.fn() } as never;
    const vfs = { readFile: vi.fn() } as never;
    const sourceMaps = {
      resolve: vi.fn((l: unknown) => l),
    } as never;

    const panel = new ProblemsPanel(root, engine, makeStore() as never, editor, tabs, vfs, sourceMaps);
    // render is queued synchronously in constructor; give microtasks a turn
    await Promise.resolve();
    await Promise.resolve();

    const steps = root.querySelector('.problem-recovery-steps');
    expect(steps, 'recovery list should render').not.toBeNull();
    expect(steps!.tagName).toBe('OL');
    const items = Array.from(steps!.querySelectorAll('li')).map((li) => li.textContent);
    expect(items).toHaveLength(3);
    expect(items[0]).toContain('Open');
    expect(items.join(' ')).toContain(')');
    expect(items[2]).toContain('save to rebuild');

    const heading = root.querySelector('.problem-recovery-heading');
    expect(heading?.textContent).toBe('To recover');
    expect(steps!.getAttribute('aria-labelledby')).toBe(heading?.id);

    // The primary action still exists and still targets this diagnostic.
    const primary = root.querySelector('.problem-action-primary');
    expect(primary).not.toBeNull();
    expect(primary!.getAttribute('data-action')).toBe('open');
    panel.dispose?.();
  });

  it('renders recovery steps for a missing-module diagnostic too', async () => {
    engine.ingest([{
      message: 'Could not resolve "./nope"',
      severity: 'error',
      source: 'esbuild',
      file: '/main.jsx',
      line: 1,
      col: 1,
    }]);

    const editor = { getCurrentFile: () => '/main.jsx', jumpToLine: vi.fn() } as never;
    const tabs = { openFile: vi.fn() } as never;
    const vfs = { readFile: vi.fn() } as never;
    const sourceMaps = { resolve: vi.fn((l: unknown) => l) } as never;

    const panel = new ProblemsPanel(root, engine, makeStore() as never, editor, tabs, vfs, sourceMaps);
    await Promise.resolve();
    await Promise.resolve();

    const items = Array.from(root.querySelectorAll('.problem-recovery-steps li')).map(
      (li) => li.textContent
    );
    expect(items).toHaveLength(3);
    expect(items[1]).toContain('./nope');
    panel.dispose?.();
  });
});
