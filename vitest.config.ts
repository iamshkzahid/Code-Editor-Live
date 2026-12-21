import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    environmentMatchGlobs: [
      ['tests/phase5b.test.ts', 'jsdom'],
      ['tests/phase5-enhancement.test.ts', 'jsdom'],
      ['tests/phase5f-autosave-hardening.test.ts', 'jsdom'],
      ['tests/phase5h-search-shortcut.test.ts', 'jsdom'],
      ['tests/phase5g-folder.test.ts', 'jsdom'],
      ['tests/phase5i-goto-line.test.ts', 'jsdom'],
      ['tests/phase5j-workspace-portability.test.ts', 'jsdom'],
      ['tests/phase5k-guided-recovery.test.ts', 'jsdom'],
    ],
  },
});
