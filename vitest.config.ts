import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // The limit .github/test-durations.json enforces. A new failure is checked again after two seconds.
    testTimeout: 30_000,
    reporters: ['default', ['junit', { outputFile: 'dist/junit.xml' }]],
  },
});
