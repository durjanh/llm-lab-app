import { defineConfig, mergeConfig } from 'vitest/config';
import vite from './vite.config';

/* The tests use the site's own Vite config (aliases, plugins), plus a setup file run before every test file.
   A test may take 20 seconds, not the usual 5: that has to be longer than one wait for an element (5 seconds, in the
   setup file), or a missing element is reported only as "timed out", and the simulations need it when every test runs
   at once under coverage. */
export default mergeConfig(vite, defineConfig({ test: { setupFiles: ['src/testing/setup.ts'], testTimeout: 20_000 } }));
