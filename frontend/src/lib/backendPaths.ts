/**
 * The addresses the backend serves rather than the app: the API, the browser models' files, and the site builder's
 * sites and their earlier versions. The router leaves links to them to the browser, the dev server sends them to the
 * backend (vite.config.ts), and the static host must not answer them with the app (public/staticwebapp.config.json,
 * checked against this list by a test). No imports, so vite.config.ts can load it.
 */
export const BACKEND_PREFIXES = ['api', 'models', 'sites', 'site-versions'] as const;

/** The dev server's proxy key (a leading ^ makes it a pattern): each prefix, bare or followed by a path. */
export const BACKEND_PROXY = `^/(${BACKEND_PREFIXES.join('|')})(/|$)`;

/** Whether a path is one of the backend's own addresses. */
export const isBackendPath = (pathname: string) => BACKEND_PREFIXES.some((p) => pathname.startsWith(`/${p}/`));
