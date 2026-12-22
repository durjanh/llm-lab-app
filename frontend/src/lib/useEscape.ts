import { useEffect, useLayoutEffect, useRef } from 'react';

/** Calls `onEscape` when Escape is pressed anywhere on the page, while `active`. The latest `onEscape` is always the
    one called, so a caller need not keep it stable, and the listener is removed when it stops being active. */
export function useEscape(onEscape: () => void, active = true): void {
  const latest = useRef(onEscape);
  useLayoutEffect(() => {
    latest.current = onEscape;
  });
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') latest.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active]);
}
