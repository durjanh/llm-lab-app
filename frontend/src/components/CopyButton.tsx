import { useEffect, useState } from 'react';

/** Copies text and says "Copied" for two seconds, or "Select and copy" where the clipboard is not allowed. `text` is
    the text itself, or a function that reads it when clicked (code shown on the page). When the text changes, the
    label goes back to `label`, so it never claims to have copied what is now shown. */
export function CopyButton({
  text,
  label = 'Copy',
  className = 'btn small',
}: {
  text: string | (() => string);
  label?: string;
  className?: string;
}) {
  const fixed = typeof text === 'string' ? text : null;
  const [state, setState] = useState<{ text: string | null; said: string } | null>(null);
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(null), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  const say = (said: string) => setState({ text: fixed, said });
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        if (!navigator.clipboard) return say('Select and copy');
        navigator.clipboard.writeText(fixed ?? (text as () => string)()).then(
          () => say('Copied'),
          () => say('Select and copy'),
        );
      }}
    >
      {state && state.text === fixed ? state.said : label}
    </button>
  );
}
