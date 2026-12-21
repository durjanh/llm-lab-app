import { useState, type ReactNode } from 'react';
import { search } from './maps';

/* The search box and the lists of links beside each map. Choosing a result goes to it and empties the box. */

/** A row in a list beside a map: a link to a place on it, then a note. */
export function Row({ label, note, onPick }: { label: string; note?: ReactNode; onPick: () => void }) {
  return (
    <li>
      <button onClick={onPick}>{label}</button>
      {note !== undefined && <span className="muted"> {note}</span>}
    </li>
  );
}

interface Props {
  label: string;
  names: string[];
  weight: (i: number) => number;
  /** What to say when nothing has that name. */
  nothing: string;
  onPick: (i: number) => void;
}

export function FindBox({ label, names, weight, nothing, onPick }: Props) {
  const [typed, setTyped] = useState('');
  const found = search(names, weight, typed);
  return (
    <>
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
      />
      {typed && (
        <ul className="se-list">
          {found.map((i) => (
            <Row
              key={i}
              label={names[i]}
              onPick={() => {
                setTyped('');
                onPick(i);
              }}
            />
          ))}
          {!found.length && <li className="muted">{nothing}</li>}
        </ul>
      )}
    </>
  );
}
