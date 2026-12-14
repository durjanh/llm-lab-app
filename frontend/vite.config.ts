import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, runnerImport, searchForWorkspaceRoot, type Plugin } from 'vite';
import { BACKEND_PROXY } from './src/lib/backendPaths';

// In development, Vite serves the pages and forwards API calls and local model files to the
// FastAPI backend on port 8000 (set LLM_LAB_API to use another). `npm run build` writes dist/,
// which the backend serves itself.
const api = process.env.LLM_LAB_API ?? 'http://127.0.0.1:8000';
// LLM_LAB_MEDASSIST_API=http://127.0.0.1:5080 sends the MedAssist page's calls to the .NET API (dotnet/) instead,
// which serves the same /api/medassist routes and JSON. Everything else still goes to the Python backend.
const medassist = process.env.LLM_LAB_MEDASSIST_API;

/**
 * What the site tells search engines and AI crawlers (src/lib/seo.ts): head tags in index.html, and sitemap.xml,
 * robots.txt and llms.txt written beside the pages, all from the page registry, so a new page is listed by itself.
 */
function seo(): Plugin {
  const [seoFile, registryFile, cardsFile] = [
    './src/lib/seo.ts',
    './src/pages/registry.ts',
    './src/pages/index/cards.ts',
  ];
  let loaded: ReturnType<typeof load> | null = null; // loaded once, and again only when one of the files changes
  let serving = false;
  async function load() {
    const alias = { '@': fileURLToPath(new URL('./src', import.meta.url)) };
    const get = async <T>(file: string) => (await runnerImport<T>(file, { resolve: { alias } })).module;
    const [lib, { PAGES }, { CARDS }] = await Promise.all([
      get<typeof import('./src/lib/seo')>(seoFile),
      get<typeof import('./src/pages/registry')>(registryFile),
      get<typeof import('./src/pages/index/cards')>(cardsFile),
    ]);
    return { lib, PAGES, CARDS };
  }
  const data = () => (loaded ??= load());
  return {
    name: 'llm-lab-seo',
    configResolved(config) {
      serving = config.command === 'serve';
    },
    configureServer(server) {
      const watched = [seoFile, registryFile, cardsFile].map((f) => fileURLToPath(new URL(f, import.meta.url)));
      server.watcher.on('change', (file) => {
        if (watched.includes(file)) loaded = null;
      });
    },
    async transformIndexHtml(html) {
      try {
        const { lib, PAGES } = await data();
        const home = PAGES.find((p) => p.path === '/')!;
        return {
          html: html.replace(/<title>.*<\/title>/, `<title>${lib.pageTitle(home)}</title>`),
          tags: lib.headTags(PAGES.length),
        };
      } catch (err) {
        loaded = null;
        if (!serving) throw err; // a build must not ship without its description
        console.warn(`llm-lab-seo: the head tags are left out until this is fixed: ${(err as Error).message}`);
        return html; // in development, a mistake in those files must not take every page down
      }
    },
    async generateBundle() {
      const { lib, PAGES, CARDS } = await data();
      for (const [fileName, source] of [
        ['sitemap.xml', lib.sitemap(PAGES)],
        ['robots.txt', lib.robots()],
        ['llms.txt', lib.llmsTxt(PAGES, CARDS)],
      ]) {
        this.emitFile({ type: 'asset', fileName, source });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), seo()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.LLM_LAB_DEV_PORT ?? 5173),
    strictPort: true,
    // The agent frameworks page shows the example scripts themselves, from examples/sdks/ beside the frontend.
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), '../examples/sdks'] },
    proxy: {
      ...(medassist ? { '/api/medassist': medassist } : {}), // listed first, so it wins over /api
      [BACKEND_PROXY]: api, // the backend's addresses, bare or with a path (src/lib/backendPaths.ts)
    },
  },
  build: { chunkSizeWarningLimit: 800 },
});
