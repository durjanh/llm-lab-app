import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { REPO } from '@/lib/author';
import { statusService } from '@/services/statusService';

const HIDDEN = 'backend-note-hidden';

/**
 * A note under the nav when the lab's backend cannot be reached, so a page that needs it reads as expected rather than
 * broken. The public site has no backend on purpose (model calls cost money), so there it says how to run the lab on
 * your own machine; on this machine it says how to start the backend. Hiding it lasts until the tab is closed.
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

  useEffect(() => {
    let current = true;
    // A reachable backend is cached, so this asks again only while there is none: start it and the note goes.
    void statusService.status().then((s) => current && setDown(!s.available));
    return () => {
      current = false;
    };
  }, [pathname]);

  if (!down || hidden) return null;
  const hide = () => {
    setHidden(true);
    try {
      sessionStorage.setItem(HIDDEN, '1');
    } catch {
      /* storage unavailable: hidden for this page view only */
    }
  };
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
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
      <button type="button" className="backend-note-hide" onClick={hide} aria-label="Hide this note">
        Hide
      </button>
    </div>
  );
}
