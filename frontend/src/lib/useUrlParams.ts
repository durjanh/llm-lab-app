import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';

/**
 * A page's URL parameters, applied on every navigation that brings any of them, the same address twice included, so a
 * link from elsewhere in the lab (a site-search result, say) sets the page up even when it is already open. With
 * `clear`, they are then removed from the address, so a reload or a shared link shows the page as it starts.
 * Returns the values on this render, for the page's first state.
 */
export function useUrlParams<K extends string>(
  names: readonly K[],
  apply: (values: Record<K, string>) => void,
  { clear = false }: { clear?: boolean } = {},
): Record<K, string> {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const values = Object.fromEntries(names.map((n) => [n, params.get(n) ?? ''])) as Record<K, string>;
  const seen = names.map((n) => values[n]).join('\n');
  useEffect(() => {
    if (!names.some((n) => values[n])) return;
    apply(values);
    if (clear) navigate(location.pathname, { replace: true });
    // keyed on the values and the navigation; `apply` is the page's own setter and changes every render
  }, [seen, location.key]);
  return values;
}
