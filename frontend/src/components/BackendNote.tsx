import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { REPO } from '@/lib/author';
import { SITE_URL } from '@/lib/seo';
import { statusService } from '@/services/statusService';

const HIDDEN = 'backend-note-hidden';

/** The public copy: its own address, or the host's. Anywhere else (localhost, a LAN address) is someone's machine. */
export function isPublicSite(hostname: string): boolean {
  const own = new URL(SITE_URL).hostname;
  return hostname === own || hostname === `www.${own}` || hostname.endsWith('.azurestaticapps.net');
}

/**
 * A note under the nav when the lab's backend cannot be reached, so a page that needs it reads as expected rather than
 * broken. The public site has no backend on purpose (model calls cost money), so there it says how to run the lab on
 * your own machine; on this machine it says how to start the backend. Hide folds it to one line with a Show button,
 * for the rest of the visit.
 */
export function BackendNote() {
  const { pathname } = useLocation();
  const [down, setDown] = useState(false);
  const settled = useRef(false); // the public site has no backend to wait for: one check is enough
  const [hidden, setHidden] = useState(() => {
    try {
      return sessionStorage.getItem(HIDDEN) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (settled.current) return;
    let current = true;
    // On someone's machine this asks again on each page while there is no backend, so starting it clears the note.
    // A reachable backend is cached, so that costs nothing once it is up.
    void statusService.status().then((s) => {
      if (!current) return;
      setDown(!s.available);
      settled.current = !s.available && isPublicSite(location.hostname);
    });
    return () => {
      current = false;
    };
  }, [pathname]);

  if (!down) return null;
  const fold = (folded: boolean) => {
    setHidden(folded);
    try {
      if (folded) sessionStorage.setItem(HIDDEN, '1');
      else sessionStorage.removeItem(HIDDEN);
    } catch {
      /* storage unavailable: folded for this page view only */
    }
  };
  const local = !isPublicSite(location.hostname);
  if (hidden) {
    // Folded to one line, never gone: a page's error still points here.
    return (
      <div className="backend-note folded" role="status">
        <p>{local ? 'The lab backend is not running.' : 'This public copy runs without its backend, on purpose.'}</p>
        <button type="button" className="backend-note-hide" onClick={() => fold(false)} aria-label="Show the note">
          Show
        </button>
      </div>
    );
  }
  return (
    <div className="backend-note" role="status">
      {local ? (
        <p>
          <b>The lab backend is not running.</b> Pages that call a model, a database or Azure need it. From the project
          folder: <code>source .venv/bin/activate</code>, then <code>python -m backend --budget 1</code>.
        </p>
      ) : (
        <p>
          <b>This public copy runs without its backend, on purpose.</b> Every page that works in your browser works
          here. Pages that call a model, a database or Azure show an error instead: that is expected, not broken. The
          backend is not hosted, so the site costs nothing in model calls. To use those pages, run the lab on your own
          computer, with a free open model on your machine if you have no API key.{' '}
          <a href={`${REPO}#start`} target="_blank" rel="noreferrer">
            How to run it
          </a>{' '}
          ·{' '}
          <a href={`${REPO}#a-local-open-model-at-no-cost-per-token`} target="_blank" rel="noreferrer">
            The free local model
          </a>
        </p>
      )}
      <button type="button" className="backend-note-hide" onClick={() => fold(true)} aria-label="Fold this note">
        Hide
      </button>
    </div>
  );
}
