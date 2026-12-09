import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, runnerImport, type Plugin } from 'vite';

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
  const load = async () => {
    const alias = { '@': fileURLToPath(new URL('./src', import.meta.url)) };
    const get = async <T>(file: string) => (await runnerImport<T>(file, { resolve: { alias } })).module;
    const [lib, { PAGES }, { CARDS }] = await Promise.all([
      get<typeof import('./src/lib/seo')>('./src/lib/seo.ts'),
      get<typeof import('./src/pages/registry')>('./src/pages/registry.ts'),
      get<typeof import('./src/pages/index/cards')>('./src/pages/index/cards.ts'),
    ]);
    return { lib, PAGES, CARDS };
  };
  return {
    name: 'llm-lab-seo',
    async transformIndexHtml(html) {
      const { lib, PAGES } = await load();
      const home = PAGES.find((p) => p.path === '/')!;
      return {
        html: html.replace(/<title>.*<\/title>/, `<title>${lib.pageTitle(home)}</title>`),
        tags: lib.headTags(PAGES.length),
      };
    },
    async generateBundle() {
      const { lib, PAGES, CARDS } = await load();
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
    proxy: {
      ...(medassist ? { '/api/medassist': medassist } : {}), // listed first, so it wins over /api
      '/api': api,
      '/models': api,
      '/sites/': api, // /sites/<id>/ serves the site builder's sites
      '/site-versions/': api, // /site-versions/<id>/<n>/ serves an earlier version of one
    },
  },
  build: { chunkSizeWarningLimit: 800 },
});
