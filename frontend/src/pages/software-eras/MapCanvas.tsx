import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import type { Paint, Size, View } from './draw';
import { Grid, type Point } from './maps';

/* A map you can pan, zoom and click. It draws only when something changes: nothing on these maps moves by itself.
   Drag to pan, wheel or pinch or the buttons to zoom, click a place to choose it. Everything the mouse can reach can
   also be reached from the search box and the lists beside the map. */

export interface MapHandle {
  /** Brings a point to the middle, at least this close. */
  goTo: (p: Point, k: number) => void;
}
interface Props {
  at: Point[];
  paint: Paint;
  label: string;
  onSelect: (i: number) => void;
}

const CLICK = 5; // a press that moves less than this is a click

export const MapCanvas = forwardRef<MapHandle, Props>(function MapCanvas({ at, paint, label, onSelect }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ k: 1, x: 0, y: 0 });
  const least = useRef(1);
  const frame = useRef(0);
  const painter = useRef(paint);
  painter.current = paint;
  const select = useRef(onSelect);
  select.current = onSelect;
  const grid = useMemo(() => new Grid(at, 2), [at]);

  const size = (): Size => ({ w: canvas.current!.clientWidth, h: canvas.current!.clientHeight });
  const draw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const c = canvas.current;
      const ctx = c?.getContext('2d');
      if (!c || !ctx) return;
      const { w, h } = size();
      const sharp = window.devicePixelRatio || 1;
      if (c.width !== Math.round(w * sharp) || c.height !== Math.round(h * sharp)) {
        c.width = Math.round(w * sharp);
        c.height = Math.round(h * sharp);
      }
      ctx.setTransform(sharp, 0, 0, sharp, 0, 0);
      painter.current(ctx, view.current, { w, h });
    });
  }, []);

  const fit = useCallback(() => {
    const { w, h } = size();
    const [x0, x1, y0, y1] = at.reduce(
      ([a, b, c, d], p) => [Math.min(a, p.x), Math.max(b, p.x), Math.min(c, p.y), Math.max(d, p.y)],
      [Infinity, -Infinity, Infinity, -Infinity],
    );
    const k = at.length ? Math.min(w / (x1 - x0 + 4), h / (y1 - y0 + 4)) : 1;
    least.current = k * 0.7;
    view.current = at.length ? { k, x: w / 2 - ((x0 + x1) / 2) * k, y: h / 2 - ((y0 + y1) / 2) * k } : view.current;
    draw();
  }, [at, draw]);

  /** Zooms about a point on the canvas, so what is under the pointer stays under it. */
  const zoom = useCallback(
    (by: number, x: number, y: number) => {
      const v = view.current;
      const k = Math.max(least.current, Math.min(90, v.k * by));
      view.current = { k, x: x - ((x - v.x) * k) / v.k, y: y - ((y - v.y) * k) / v.k };
      draw();
    },
    [draw],
  );

  useImperativeHandle(ref, () => ({
    goTo(p, closest) {
      const { w, h } = size();
      const k = Math.max(view.current.k, closest);
      view.current = { k, x: w / 2 - p.x * k, y: h / 2 - p.y * k };
      draw();
    },
  }));

  useEffect(() => fit(), [fit]);
  useEffect(() => draw(), [paint, draw]);
  useEffect(() => {
    const c = canvas.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault(); // not a React handler: those cannot stop the page scrolling
      zoom(Math.exp(-e.deltaY * 0.002), e.offsetX, e.offsetY);
    };
    c.addEventListener('wheel', wheel, { passive: false });
    const resized = new ResizeObserver(() => draw());
    resized.observe(c);
    return () => {
      c.removeEventListener('wheel', wheel);
      resized.disconnect();
      cancelAnimationFrame(frame.current);
    };
  }, [zoom, draw]);

  const held = useRef(new Map<number, Point>());
  const moved = useRef(0);
  const spot = (e: React.PointerEvent): Point => {
    const box = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const down = (e: React.PointerEvent) => {
    canvas.current!.setPointerCapture?.(e.pointerId);
    if (!held.current.size) moved.current = 0;
    held.current.set(e.pointerId, spot(e));
  };
  const move = (e: React.PointerEvent) => {
    const was = held.current.get(e.pointerId);
    if (!was) return;
    const now = spot(e);
    moved.current += Math.hypot(now.x - was.x, now.y - was.y);
    const other = [...held.current].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const apart = Math.hypot(was.x - other.x, was.y - other.y) || 1;
      zoom(Math.hypot(now.x - other.x, now.y - other.y) / apart, (now.x + other.x) / 2, (now.y + other.y) / 2);
    } else {
      view.current = { ...view.current, x: view.current.x + now.x - was.x, y: view.current.y + now.y - was.y };
      draw();
    }
    held.current.set(e.pointerId, now);
  };
  const up = (e: React.PointerEvent) => {
    if (!held.current.delete(e.pointerId) || moved.current > CLICK || held.current.size) return;
    const { k, x, y } = view.current;
    const s = spot(e);
    const p = { x: (s.x - x) / k, y: (s.y - y) / k };
    const away = (i: number) => Math.hypot(at[i].x - p.x, at[i].y - p.y);
    const near = grid.near(p.x, p.y).sort((a, b) => away(a) - away(b))[0];
    select.current(near !== undefined && away(near) * k < Math.max(12, k * 1.4) ? near : -1);
  };
  const middle = (by: number) => {
    const { w, h } = size();
    zoom(by, w / 2, h / 2);
  };

  return (
    <div className="se-map">
      <canvas
        ref={canvas}
        role="img"
        aria-label={label}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={(e) => held.current.delete(e.pointerId)}
      />
      <div className="se-zoom">
        <button type="button" aria-label="Zoom in" onClick={() => middle(1.6)}>
          +
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => middle(1 / 1.6)}>
          −
        </button>
        <button type="button" onClick={fit}>
          All
        </button>
      </div>
    </div>
  );
});
