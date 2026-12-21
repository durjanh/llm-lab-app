// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { atlasPainter, paintCode, RELATION_COLOUR, type Paint, type View } from './draw';
import { MapCanvas, type MapHandle } from './MapCanvas';
import { atlasOf, codeMap, type ModelRow } from './maps';
import { fakeCanvas } from './fakeCanvas';

let drawn: ReturnType<typeof fakeCanvas>;
beforeEach(() => {
  drawn = fakeCanvas();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const AT = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]; // prettier-ignore
const frame = () => act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));

async function mount() {
  const views: View[] = [];
  const paint: Paint = (_c, v) => void views.push({ ...v });
  const onSelect = vi.fn();
  const handle = createRef<MapHandle>();
  const { unmount } = render(<MapCanvas ref={handle} at={AT} paint={paint} label="A map" onSelect={onSelect} />);
  await frame();
  return { canvas: screen.getByRole('img'), views, onSelect, handle, unmount, last: () => views.at(-1)! };
}
/** Where a point of the map is on the canvas now. */
const place = (v: View, i: number) => ({ clientX: AT[i].x * v.k + v.x, clientY: AT[i].y * v.k + v.y });

describe('the map canvas', () => {
  it('shows the whole map at first, in the middle', async () => {
    const { last } = await mount();
    expect(last().k).toBeCloseTo(600 / 14);
    expect(place(last(), 0).clientY).toBeGreaterThan(0);
    expect(place(last(), 2).clientY).toBeLessThan(600);
    expect(place(last(), 0).clientX + place(last(), 2).clientX).toBeCloseTo(800);
  });

  it('selects what is clicked, and nothing for the sea or after a drag', async () => {
    const { canvas, onSelect, last } = await mount();
    const click = (at: object) => {
      fireEvent.pointerDown(canvas, { pointerId: 1, ...at });
      fireEvent.pointerUp(canvas, { pointerId: 1, ...at });
    };
    click(place(last(), 1));
    expect(onSelect).toHaveBeenLastCalledWith(1);
    click({ clientX: 2, clientY: 2 });
    expect(onSelect).toHaveBeenLastCalledWith(-1);
    const before = last();
    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 150, clientY: 130 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 150, clientY: 130 });
    await frame();
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect([last().x - before.x, last().y - before.y]).toEqual([50, 30]);
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 300, clientY: 300 }); // not held: it does not move
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 300, clientY: 300 });
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('zooms about the pointer, within limits, with the wheel, the buttons and a pinch', async () => {
    const { canvas, last, onSelect } = await mount();
    const all = last();
    const wheel = new WheelEvent('wheel', { deltaY: -300, cancelable: true });
    Object.defineProperties(wheel, { offsetX: { value: 200 }, offsetY: { value: 150 } });
    act(() => void canvas.dispatchEvent(wheel));
    await frame();
    expect(wheel.defaultPrevented).toBe(true);
    expect(last().k).toBeGreaterThan(all.k);
    expect((200 - last().x) / last().k).toBeCloseTo((200 - all.x) / all.k); // the point under the pointer stayed
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    await frame();
    expect(last().k).toBe(90);
    for (let i = 0; i < 9; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    await frame();
    expect(last().k).toBeCloseTo(all.k * 0.7);
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await frame();
    expect(last()).toEqual(all);

    fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 300, clientY: 300 });
    fireEvent.pointerDown(canvas, { pointerId: 2, clientX: 400, clientY: 300 });
    fireEvent.pointerMove(canvas, { pointerId: 2, clientX: 450, clientY: 300 });
    fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 450, clientY: 300 });
    fireEvent.pointerCancel(canvas, { pointerId: 1 });
    await frame();
    expect(last().k).toBeCloseTo(all.k * 1.5);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('goes to a point, draws again when resized, and stops when it leaves the page', async () => {
    const { handle, last, views, unmount } = await mount();
    act(() => handle.current!.goTo(AT[2], 60));
    await frame();
    expect(last().k).toBe(60);
    expect(place(last(), 2)).toEqual({ clientX: 400, clientY: 300 });
    const n = views.length;
    act(() => drawn.resize());
    await frame();
    expect(views).toHaveLength(n + 1);
    unmount();
    expect(drawn.watching()).toBe(0);
  });

  it('copes with a map of nothing', async () => {
    const paint = vi.fn();
    render(<MapCanvas at={[]} paint={paint} label="Empty" onSelect={vi.fn()} />);
    await frame();
    expect(paint.mock.lastCall![1]).toEqual({ k: 1, x: 0, y: 0 });
  });
});

const SIZE = { w: 400, h: 300 };
const run = (paint: Paint, view: View) => {
  drawn.texts.length = 0;
  drawn.fills.length = 0;
  paint(document.createElement('canvas').getContext('2d')!, view, SIZE);
  return drawn;
};

describe('drawing the map of code', () => {
  const tags = (g: string) => [`${g}1`, `${g}2`, `${g}3`];
  const map = codeMap(
    [...'aaaaaabbbbbb'].map((g, i) => ({ name: `o/${g}${i}`, weight: 12 - i, tags: tags(g), about: '' })),
  );
  const names = ['Alphaland', 'Betania'];
  const look = { names, selected: -1, gold: null };
  const over = (i: number, k: number): View => ({ k, x: 200 - map.at[i].x * k, y: 150 - map.at[i].y * k });

  it('gives land to the nearest project, and leaves the rest as sea', () => {
    const { pixels } = run(paintCode(map, look), over(0, 12));
    const land = pixels().filter((_, i) => i % 4 === 3 && pixels()[i] === 255).length;
    expect(land).toBeGreaterThan(50);
    expect(land).toBeLessThan((200 * 150) / 2);
  });

  it('names the countries from afar, and the projects and links close to', () => {
    expect(run(paintCode(map, look), over(0, 8)).texts).toContain('Alphaland');
    expect(drawn.texts).not.toContain('a0');
    expect(run(paintCode(map, look), over(0, 60)).texts).toContain('a0');
    expect(drawn.lines()).toBeGreaterThan(0);
    expect(run(paintCode(map, look), { k: 8, x: 9999, y: 9999 }).texts).toEqual([]); // nothing in view, nothing written
  });

  it('keeps its drawing buffers while the size stays the same, as panning repaints every frame', () => {
    const made = vi.spyOn(document, 'createElement');
    const paint = paintCode(map, look);
    const ctx = document.createElement('canvas').getContext('2d')!;
    made.mockClear();
    paint(ctx, over(0, 12), SIZE);
    paint(ctx, over(1, 12), SIZE);
    expect(made).toHaveBeenCalledTimes(1);
    paint(ctx, over(1, 12), { w: 200, h: 300 });
    expect(made).toHaveBeenCalledTimes(2);
  });

  it('marks the one chosen, and lights Software 3.0 in gold', () => {
    expect(run(paintCode(map, { ...look, selected: 0 }), over(0, 8)).texts).toContain('o/a0');
    const gold = map.places.map((_, i) => i === 0);
    const bright = (p: Uint8ClampedArray) => p.filter((_, i) => i % 4 === 0 && p[i] === 250).length;
    expect(bright(run(paintCode(map, { ...look, gold }), over(0, 12)).pixels())).toBeGreaterThan(0);
    expect(bright(run(paintCode(map, look), over(0, 12)).pixels())).toBe(0);
  });
});

describe('drawing the atlas', () => {
  const relations = ['finetune', 'merge'];
  const rows: ModelRow[] = [
    ['a/base', 9, 1, 0, -1, []],
    ['b/other', 9, 1, 0, -1, []],
    ...Array.from({ length: 30 }, (_, i): ModelRow => [`c/tune${i}`, 1, 1, 0, 0, [0]]),
    ['d/merge', 1, 1, 0, 1, [0, 1]],
    ['d/of-merge', 1, 1, 0, 0, [32]],
  ];
  const atlas = atlasOf(rows);
  const over = (i: number, k: number): View => ({ k, x: 200 - atlas.at[i].x * k, y: 150 - atlas.at[i].y * k });

  it('colours each model by how it was made, arcs the extra parents of a merge, and names big families', () => {
    const { fills, texts } = run(atlasPainter(rows, relations, atlas)(-1), over(0, 10));
    expect(fills).toContain(RELATION_COLOUR.finetune);
    expect(fills).toContain(RELATION_COLOUR.merge);
    expect(drawn.curves()).toBe(1);
    expect(texts).toContain('base');
    expect(texts).not.toContain('tune3');
  });

  it('names every model close to, marks the one chosen, and skips what is out of view', () => {
    expect(run(atlasPainter(rows, relations, atlas)(-1), over(3, 60)).texts).toContain('tune1');
    expect(run(atlasPainter(rows, relations, atlas)(33), over(33, 10)).texts).toContain('d/of-merge');
    expect(run(atlasPainter(rows, relations, atlas)(-1), { k: 10, x: 9999, y: 9999 }).texts).toEqual([]);
  });
});
