/**
 * Code Editor Live V3.0 — Phase 5E Validation Test: Preview Recovery & Resilience
 * Verifies freeze-on-failure, last-working preview retention, and state recovery under build failure.
 */
import { describe, it, expect } from 'vitest';
import { PreviewRecovery } from '../src/core/PreviewRecovery';

describe('Phase 5E Validation — Preview Recovery & Resilience', () => {
  it('freezes preview on failure and preserves last working compiled output', () => {
    const recovery = new PreviewRecovery();
    const urlV1 = recovery.commitSuccess('<html>V1</html>', 'console.log("v1")', '');
    expect(recovery.getMode()).toBe('current');
    expect(recovery.getDisplayUrl()).toBe(urlV1);

    const urlV2 = recovery.commitSuccess('<html>V2</html>', 'console.log("v2")', '');
    expect(recovery.getMode()).toBe('current');
    expect(recovery.getDisplayUrl()).toBe(urlV2);

    // Simulate build failure: preview should freeze on last working (V2)
    recovery.freezeOnFailure();
    expect(recovery.getMode()).toBe('last_working');
    expect(recovery.isStale()).toBe(true);
    expect(recovery.getDisplayUrl()).toBe(urlV2);
    expect(recovery.getLastWorking()?.js).toBe('console.log("v2")');

    recovery.dispose();
  });

  it('recovers to current mode upon subsequent successful build', () => {
    const recovery = new PreviewRecovery();
    recovery.commitSuccess('<html>V1</html>', 'v1', '');
    recovery.freezeOnFailure();
    expect(recovery.getMode()).toBe('last_working');

    // Subsequent successful build recovers to current mode
    const urlV3 = recovery.commitSuccess('<html>V3</html>', 'v3', '');
    expect(recovery.getMode()).toBe('current');
    expect(recovery.getDisplayUrl()).toBe(urlV3);
    expect(recovery.isStale()).toBe(false);

    recovery.dispose();
  });
});
