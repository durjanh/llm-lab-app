import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { REPO } from '@/lib/author';
import { SITE_URL } from '@/lib/seo';
import { statusService } from '@/services/statusService';

const HIDDEN = 'backend-note-hidden';
const OWN_HOST = new URL(SITE_URL).hostname;

/** The public copy: its own address, or the host's. Anywhere else (localhost, a LAN address) is someone's machine. */
export function isPublicSite(hostname: string): boolean {
  return hostname === OWN_HOST || hostname === `www.${OWN_HOST}` || hostname.endsWith('.azurestaticapps.net');
}

/**
 * A note under the nav when the lab's backend cannot be reached, so a page that needs it reads as expected rather than
 * broken. The public site has no backend on purpose (model calls cost money), so there it says how to run the lab on
 * your own machine; on this machine it says how to start the backend. Hide shrinks it to one line with a Show button,
 * for the rest of the visit. On a phone the longer sentences are left out (`.backend-note-more`), so the note does not
 * fill the first screen.
 */
export function BackendNote() {
  const { pathname } = useLocation();
  const [down, setDown] = useState(false);
  const [hidden, setHidden] = useState(() => {
    try {
      return sessionStorage.getItem(HIDDEN) === '1';
    } catch {
      return false;
    }
  });
  const local = !isPublicSite(location.hostname);
  const settled = down && !local; // the public site has no backend to wait for: one check is enough

  useEffect(() => {
    if (settled) return;
    let current = true;
    // On someone's machine this asks again on each page while there is no backend, so starting it clears the note.
    // A reachable backend is cached, so that costs nothing once it is up.
    void statusService.status().then((s) => current && setDown(!s.available));
    return () => {
      current = false;
    };
  }, [pathname, settled]);

  if (!down) return null;
  const hide = (on: boolean) => {
    setHidden(on);
    try {
      if (on) sessionStorage.setItem(HIDDEN, '1');
      else sessionStorage.removeItem(HIDDEN);
    } catch {
      /* storage unavailable: hidden for this page view only */
    }
  };
  const lead = local ? 'The lab backend is not running.' : 'This public copy runs without its backend, on purpose.';
  // Hidden, it stays as one line, never gone: a page's error still points here.
  return (
    <div className={`backend-note${hidden ? ' collapsed' : ''}`} role="status">
      {hidden ? (
        <p>{lead}</p>
      ) : local ? (
        <p>
          <b>{lead}</b> Pages that call a model, a database or Azure need it. From the project folder:{' '}
          <code>source .venv/bin/activate</code>, then <code>python -m backend --budget 1</code>.
        </p>
      ) : (
        <p>
          <b>{lead}</b>
          <span className="backend-note-more"> Every page that works in your browser works here.</span> Pages that call
          a model, a database or Azure show an error instead: that is expected, not broken.
          <span className="backend-note-more">
            {' '}
            The backend is not hosted, so the site costs nothing in model calls. To use those pages, run the lab on your
            own computer, with a free open model on your machine if you have no API key.
          </span>{' '}
          <a href={`${REPO}#start`} target="_blank" rel="noreferrer">
            How to run it
          </a>{' '}
          ·{' '}
          <a href={`${REPO}#a-local-open-model-at-no-cost-per-token`} target="_blank" rel="noreferrer">
            The free local model
          </a>
        </p>
      )}
      <button
        type="button"
        className="backend-note-hide"
        onClick={() => hide(!hidden)}
        aria-label={hidden ? 'Show the note' : 'Hide this note'}
      >
        {hidden ? 'Show' : 'Hide'}
      </button>
    </div>
  );
}
