import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Separate from vite.config.ts on purpose: that one loads the Electron plugins,
// which would try to build/launch the main process during tests.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // These three read the local date under a TZ switch; they need their own process so the switch applies.
    poolMatchGlobs: [
      ['**/logStore.today.test.ts', 'forks'],
      ['**/CalendarPopover.test.tsx', 'forks'],
      ['**/NowAside.test.tsx', 'forks'],
    ],
  },
});
