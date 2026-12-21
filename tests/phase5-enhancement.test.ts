/**
 * Code Editor Live V3.0 — Phase 5 Enhancement Test: Accurate Source Mapping, Diagnostic Resilience & Accessible Notifications
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SourceMapResolver } from '../src/build/SourceMapResolver';
import { DiagnosticEngine } from '../src/core/DiagnosticEngine';
import { NotificationManager } from '../src/ui/NotificationManager';

describe('Phase 5 Enhancement — Diagnostics, Source Mapping & Notifications', () => {
  it('resolves source maps correctly and falls back gracefully when unmappable', () => {
    const resolver = new SourceMapResolver();
    const sourceMapJson = JSON.stringify({
      version: 3,
      sources: ['main.jsx'],
      mappings: 'AAAA,SAASA,GAAG() {}'
    });
    const base64Map = btoa(sourceMapJson);
    const bundleJs = `console.log("hello");\n//# sourceMappingURL=data:application/json;base64,${base64Map}`;

    resolver.setFromBundle(bundleJs);
    expect(resolver.hasSourceMap()).toBe(true);

    const resolved = resolver.resolve(1, 0);
    expect(resolved).not.toBeNull();
    expect(resolved?.file).toBe('/main.jsx');
    expect(resolved?.resolved).toBe(true);

    const unmappable = resolver.resolve(999, 0);
    expect(unmappable).not.toBeNull();
    expect(unmappable?.resolved).toBe(false);
    expect(unmappable?.limitation).toBeDefined();
  });

  it('ingests diagnostics with build generation tracking and suppresses stale records', () => {
    let diagnosticsState: any[] = [];
    const engine = new DiagnosticEngine({
      setDiagnostics: (d) => { diagnosticsState = d; }
    });

    engine.setBuildGeneration(1);
    engine.ingest([
      { severity: 'error', message: 'Syntax error', file: 'main.jsx', line: 10, source: 'esbuild', buildGeneration: 1 }
    ]);

    expect(diagnosticsState.length).toBe(1);
    expect(diagnosticsState[0].buildGeneration).toBe(1);

    engine.setBuildGeneration(2);
    engine.clearBuildDiagnostics();

    expect(diagnosticsState.length).toBe(0);
  });

  describe('NotificationManager', () => {
    let container: HTMLElement;
    let manager: NotificationManager;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      manager = new NotificationManager(container);
    });

    afterEach(() => {
      manager.dispose();
      container.remove();
    });

    it('shows notifications and renders correct DOM structure', () => {
      manager.show({ title: 'Build Success', message: 'Compiled in 120ms', type: 'success' });
      const card = container.querySelector('.notification');
      expect(card).not.toBeNull();
      expect(card?.textContent).toContain('Build Success');
      expect(card?.textContent).toContain('Compiled in 120ms');
    });

    it('suppresses rapid duplicate notifications', () => {
      const id1 = manager.show({ title: 'Warning', message: 'Disk space low', type: 'warning' });
      const id2 = manager.show({ title: 'Warning', message: 'Disk space low', type: 'warning' });
      expect(id1).toBeTruthy();
      expect(id2).toBe('');
      expect(container.querySelectorAll('.notification').length).toBe(1);
    });

    it('enforces maxVisible limit', () => {
      manager.show({ title: 'Note 1', type: 'info' });
      manager.show({ title: 'Note 2', type: 'info' });
      manager.show({ title: 'Note 3', type: 'info' });
      manager.show({ title: 'Note 4', type: 'info' });
      const cards = container.querySelectorAll('.notification');
      expect(cards.length).toBe(3);
      expect(cards[0].textContent).toContain('Note 4');
    });

    it('allows manual dismissal', () => {
      const id = manager.show({ title: 'Test Dismiss', type: 'info' });
      expect(container.querySelector('.notification')).not.toBeNull();
      manager.dismiss(id);
      expect(container.querySelector('.notification')).toBeNull();
    });

    it('preserves focusability and accessibility attributes', () => {
      manager.show({ title: 'A11y Test', type: 'error' });
      const card = container.querySelector('.notification');
      expect(card?.getAttribute('role')).toBe('status');
      expect(card?.getAttribute('tabindex')).toBe('0');
      expect(container.getAttribute('aria-live')).toBe('polite');
    });
  });
});
