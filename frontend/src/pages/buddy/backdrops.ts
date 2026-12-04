import { useMemo, useState } from 'react';
import { forget, keep, recall } from '@/lib/storage';

/** A scene behind a tile. Buddy's 3D view and your cut-out camera are see-through, so a scene is the tile's CSS. */
export interface Backdrop {
  id: string;
  label: string;
  css: string;
}

export const BACKDROPS: Backdrop[] = [
  { id: 'studio', label: 'Studio', css: 'radial-gradient(ellipse at 50% 35%, #f4efe6, #d9d2c5 70%)' },
  {
    id: 'office',
    label: 'Office',
    // a desk along the bottom, in front of a wall with a bright window to one side
    css:
      'linear-gradient(180deg, transparent 74%, #a58b6f 74%, #86705a 100%), ' +
      'linear-gradient(90deg, #dde3e8 0 10%, #f6f9fc 10% 34%, #dde3e8 34% 100%)',
  },
  { id: 'blue', label: 'Pale blue', css: 'radial-gradient(ellipse at 50% 35%, #eef4fb, #bfd0e4 75%)' },
  { id: 'sage', label: 'Sage', css: 'radial-gradient(ellipse at 50% 35%, #eef3ea, #bccbb3 75%)' },
  { id: 'dark', label: 'Dark', css: 'radial-gradient(ellipse at 50% 35%, #3a3f4b, #16181d 75%)' },
];

/** Your camera also has your real room, as it is or blurred. Neither paints a scene, so their CSS is empty. */
export const NONE = 'none';
export const BLUR = 'blur';
const CAMERA: Backdrop[] = [
  { id: NONE, label: 'Your room', css: '' },
  { id: BLUR, label: 'Your room, blurred', css: '' },
];

/** The choice that means your own picture. */
export const PICTURE = 'picture';
export const MAX_PICTURE_BYTES = 8 * 1024 * 1024;

export type Tile = 'buddy' | 'you';
export const choicesFor = (tile: Tile): Backdrop[] => (tile === 'you' ? [...CAMERA, ...BACKDROPS] : BACKDROPS);
const CHOICE_KEY: Record<Tile, string> = { buddy: 'buddy.backdrop', you: 'buddy.you.backdrop' };
const PICTURE_KEY = 'buddy.backdrop.picture';

function dataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

function remembered(tile: Tile, picture: string | null): string {
  const id = recall(CHOICE_KEY[tile]);
  const first = choicesFor(tile)[0].id;
  if (id === PICTURE) return picture ? id : first;
  return choicesFor(tile).some((b) => b.id === id) ? id! : first;
}

/**
 * The scenes behind Buddy and behind you, remembered in this browser. Your own picture is kept here too and sent
 * nowhere; either tile can use it. One too big for the browser to keep lasts until you leave the page.
 */
export function useBackdrops() {
  const [picture, setPicture] = useState(() => recall(PICTURE_KEY));
  const [chosen, setChosen] = useState(() => ({
    buddy: remembered('buddy', picture),
    you: remembered('you', picture),
  }));
  const [note, setNote] = useState('');

  function choose(tile: Tile, id: string) {
    setChosen((c) => ({ ...c, [tile]: id }));
    setNote('');
    keep(CHOICE_KEY[tile], id);
  }

  /** Puts your picture behind `tile`, and offers it to the other tile too. */
  async function loadPicture(file: File, tile: Tile) {
    if (!file.type.startsWith('image/')) return setNote('That is not a picture. Choose a JPEG, PNG or WebP file.');
    if (file.size > MAX_PICTURE_BYTES) return setNote('That picture is over 8 MB. Choose a smaller one.');
    let url: string;
    try {
      url = await dataUrl(file);
    } catch {
      return setNote('That picture could not be read. Try another.');
    }
    setPicture(url);
    setChosen((c) => ({ ...c, [tile]: PICTURE }));
    if (keep(PICTURE_KEY, url)) {
      keep(CHOICE_KEY[tile], PICTURE);
      setNote('');
    } else {
      forget(PICTURE_KEY); // an older picture must not come back in its place next time
      setNote('This browser cannot keep a picture that big, so it lasts until you leave the page.');
    }
  }

  // Built once per picture: it can be megabytes long, and the page re-renders many times a second during a call.
  const pictureCss = useMemo(() => (picture ? `center / cover no-repeat url("${picture}")` : ''), [picture]);
  const scene = (tile: Tile) => {
    const choice = chosen[tile];
    const css =
      choice === PICTURE && picture
        ? pictureCss
        : (choicesFor(tile).find((b) => b.id === choice) ?? choicesFor(tile)[0]).css;
    return { choice, css };
  };
  return { buddy: scene('buddy'), you: scene('you'), hasPicture: !!picture, note, choose, loadPicture };
}
