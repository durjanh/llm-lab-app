import { defineConfig, mergeConfig } from 'vitest/config';
import vite from './vite.config';

/* The tests use the site's own Vite config (aliases, plugins), plus a setup file run before every test file. */
export default mergeConfig(vite, defineConfig({ test: { setupFiles: ['src/testing/setup.ts'] } }));
