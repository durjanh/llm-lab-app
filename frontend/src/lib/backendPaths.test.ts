import { describe, expect, it } from 'vitest';
import swa from '../../public/staticwebapp.config.json';
import { BACKEND_PREFIXES, BACKEND_PROXY, isBackendPath } from './backendPaths';

describe('the backend’s own addresses', () => {
  it('are told apart from the app’s pages', () => {
    expect(isBackendPath('/api/status')).toBe(true);
    expect(isBackendPath('/site-versions/abc/2/')).toBe(true);
    expect(isBackendPath('/site-builder')).toBe(false);
    expect(isBackendPath('/api')).toBe(false);
  });

  it('all reach the backend through the dev server, bare or with a path, and pages do not', () => {
    const proxied = new RegExp(BACKEND_PROXY);
    for (const path of ['/api', '/api/status', '/models', '/models/gpt2/x.bin', '/sites/abc/', '/site-versions/a/1/'])
      expect(proxied.test(path)).toBe(true);
    for (const path of ['/site-builder', '/apis', '/', '/model-failover']) expect(proxied.test(path)).toBe(false);
  });

  it('are all kept out of the static host’s fallback to the app', () => {
    for (const p of BACKEND_PREFIXES) expect(swa.navigationFallback.exclude).toContain(`/${p}/*`);
  });
});
