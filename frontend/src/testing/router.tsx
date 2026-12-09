import type { ReactNode } from 'react';
import { MemoryRouter, useNavigate } from 'react-router';

/* Test helpers for pages that read the address: a router to render them in, and a button that navigates the way a
   link elsewhere in the lab (a site-search result, say) does while the page is open. */

export function Router({ children }: { children: ReactNode }) {
  return <MemoryRouter>{children}</MemoryRouter>;
}

export function Go({ to }: { to: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(to)}>
      go
    </button>
  );
}
