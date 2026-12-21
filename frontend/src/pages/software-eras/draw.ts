/* Painting the two maps onto a canvas. Both are dark in either theme, as maps of light on dark read best. */
import { lineage, noise, type Atlas, type CodeMap, type ModelRow, type Point } from './maps';

/** Where the map sits on the canvas: a point lands at x * k + left, y * k + top. */
export interface View {
  k: number;
  x: number;
  y: number;
}
export interface Size {
  w: number;
  h: number;
}
export type Paint = (ctx: CanvasRenderingContext2D, view: View, size: Size) => void;

export const RELATION_COLOUR: Record<string, string> = {
  finetune: '#4ade80',
  adapter: '#a78bfa',
  quantized: '#fb7185',
  merge: '#fde047',
};
export const UNSTATED = '#94a3b8';
const SEA = '#050a2e';
const BLOCK = 2; // the land is drawn in blocks of this many pixels, which gives it its ragged coast

const on = (p: Point, v: View): [number, number] => [p.x * v.k + v.x, p.y * v.k + v.y];
const inView = (x: number, y: number, s: Size, edge = 40) => x > -edge && y > -edge && x < s.w + edge && y < s.h + edge;

/** Writes labels, the most important first, leaving out any that would cover one already written. */
function writer(ctx: CanvasRenderingContext2D) {
  const taken: [number, number, number, number][] = [];
  return (text: string, x: number, y: number, size: number, colour: string, bold = false) => {
    ctx.font = `${bold ? 700 : 400} ${size}px system-ui, sans-serif`;
    const w = ctx.measureText(text).width / 2 + 3;
    const h = size / 2 + 2;
    if (taken.some(([tx, ty, tw, th]) => Math.abs(tx - x) < tw + w && Math.abs(ty - y) < th + h)) return;
    taken.push([x, y, w, h]);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(5,10,46,0.85)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = colour;
    ctx.fillText(text, x, y);
  };
}

/** Each block of land belongs to the nearest place within reach: that gives the countries, their mosaic and their
 *  coasts at once. Places are painted one at a time, keeping the nearest so far for every block. The colours and
 *  reaches are worked out once; the buffers are kept while the size stays the same, as panning repaints every frame. */
function landPainter(map: CodeMap, gold: boolean[] | null) {
  const colour = map.at.map((_, i) => {
    const tint = noise(map.countryOf[i] + 5000);
    const shade = 0.35 + 0.65 * noise(i + 9000);
    const dim = gold && !gold[i] ? 0.55 : 1;
    return (gold?.[i] ? [250, 190, 60] : [28 + 50 * tint, 60 + 85 * shade, 120 + 75 * shade]).map((c) => c * dim);
  });
  const spread = map.at.map((_, i) => 0.95 + 0.75 * noise(i));
  let kept: { w: number; h: number; layer: HTMLCanvasElement; image: ImageData; nearest: Float32Array } | null = null;
  return (view: View, size: Size): HTMLCanvasElement => {
    const [w, h] = [Math.max(1, Math.ceil(size.w / BLOCK)), Math.max(1, Math.ceil(size.h / BLOCK))];
    if (kept?.w !== w || kept.h !== h) {
      const layer = document.createElement('canvas');
      [layer.width, layer.height] = [w, h];
      const image = layer.getContext('2d')!.createImageData(w, h);
      kept = { w, h, layer, image, nearest: new Float32Array(w * h) };
    }
    const { layer, image, nearest } = kept;
    const data = image.data;
    data.fill(0);
    nearest.fill(Infinity);
    map.at.forEach((p, i) => {
      const px = (p.x * view.k + view.x) / BLOCK;
      const py = (p.y * view.k + view.y) / BLOCK;
      const reach = Math.max(0.8, (spread[i] * view.k) / BLOCK);
      if (px < -reach || py < -reach || px > w + reach || py > h + reach) return;
      const [r, g, b] = colour[i];
      for (let y = Math.max(0, Math.ceil(py - reach)); y <= Math.min(h - 1, py + reach); y++)
        for (let x = Math.max(0, Math.ceil(px - reach)); x <= Math.min(w - 1, px + reach); x++) {
          const d = (x - px) ** 2 + (y - py) ** 2;
          const at = y * w + x;
          if (d > reach * reach || d >= nearest[at]) continue;
          nearest[at] = d;
          data[at * 4] = r;
          data[at * 4 + 1] = g;
          data[at * 4 + 2] = b;
          data[at * 4 + 3] = 255;
        }
    });
    layer.getContext('2d')!.putImageData(image, 0, 0);
    return layer;
  };
}

export interface CodeLook {
  names: string[];
  selected: number;
  /** Lit in gold when given: the Software 3.0 layer. */
  gold: boolean[] | null;
}

export function paintCode(map: CodeMap, look: CodeLook): Paint {
  const heavy = map.places.map((_, i) => i).sort((a, b) => map.places[b].weight - map.places[a].weight);
  const land = landPainter(map, look.gold);
  return (ctx, view, size) => {
    ctx.fillStyle = SEA;
    ctx.fillRect(0, 0, size.w, size.h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(land(view, size), 0, 0, Math.ceil(size.w / BLOCK) * BLOCK, Math.ceil(size.h / BLOCK) * BLOCK);

    const line = (wanted: (a: number, b: number) => boolean, colour: string, width: number) => {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (const [a, b] of map.links) {
        if (!wanted(a, b)) continue;
        const [ax, ay] = on(map.at[a], view);
        const [bx, by] = on(map.at[b], view);
        if (!inView(ax, ay, size) && !inView(bx, by, size)) continue;
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
      }
      ctx.stroke();
    };
    if (view.k > 16) line((a, b) => map.countryOf[a] === map.countryOf[b], 'rgba(190,225,255,0.22)', 1);
    const write = writer(ctx);
    if (look.selected >= 0) {
      line((a, b) => a === look.selected || b === look.selected, '#ffffff', 1.5);
      const [x, y] = on(map.at[look.selected], view);
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, 2 * Math.PI);
      ctx.stroke();
      write(map.places[look.selected].name, x, y - 15, 13, '#ffffff', true);
    }
    map.countries.forEach((c, i) => {
      const [x, y] = on(c, view);
      const wide = c.r * view.k;
      if (wide > 16 && inView(x, y, size)) write(look.names[i], x, y, Math.min(20, 9 + wide / 14), '#ffffff', true);
    });
    if (view.k > 12) {
      let shown = 0;
      for (const i of heavy) {
        const [x, y] = on(map.at[i], view);
        if (!inView(x, y, size, 0)) continue;
        write(map.places[i].name.split('/').pop()!, x, y, 11, '#d6ecff');
        if (++shown > 160) break;
      }
    }
  };
}

/** The atlas's painter for a chosen model. What does not depend on the choice is worked out once, here. */
export function atlasPainter(rows: ModelRow[], relations: string[], atlas: Atlas): (selected: number) => Paint {
  const byColour = new Map<string, number[]>();
  rows.forEach((row, i) => {
    const c = RELATION_COLOUR[relations[row[4]]] ?? UNSTATED;
    const held = byColour.get(c);
    if (held) held.push(i);
    else byColour.set(c, [i]);
  });
  const bases = rows.map((_, i) => i).filter((i) => atlas.children[i].length);
  const known = [...bases].sort((a, b) => atlas.family[b] - atlas.family[a]);
  return (selected) => paintAtlas(rows, atlas, selected, byColour, bases, known);
}

function paintAtlas(
  rows: ModelRow[],
  atlas: Atlas,
  selected: number,
  byColour: Map<string, number[]>,
  bases: number[],
  known: number[],
): Paint {
  const chain = selected >= 0 ? [selected, ...lineage(atlas, selected)] : [];

  return (ctx, view, size) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, size.w, size.h);
    const spoke = (i: number) => {
      const [ax, ay] = on(atlas.at[atlas.parent[i]], view);
      const [bx, by] = on(atlas.at[i], view);
      if (!inView(ax, ay, size) && !inView(bx, by, size)) return;
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    };
    const dot = Math.max(1.4, Math.min(5, view.k * 0.22));
    for (const [c, mine] of byColour) {
      ctx.strokeStyle = c;
      ctx.fillStyle = c;
      ctx.lineWidth = 0.6;
      ctx.globalAlpha = 0.4;
      ctx.beginPath();
      for (const i of mine) if (atlas.parent[i] >= 0) spoke(i);
      ctx.stroke();
      ctx.globalAlpha = 1;
      for (const i of mine) {
        const [x, y] = on(atlas.at[i], view);
        if (inView(x, y, size, 5)) ctx.fillRect(x - dot / 2, y - dot / 2, dot, dot);
      }
    }
    ctx.strokeStyle = 'rgba(255,244,190,0.35)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (const [a, b] of atlas.others) {
      const [ax, ay] = on(atlas.at[a], view);
      const [bx, by] = on(atlas.at[b], view);
      if (!inView(ax, ay, size) && !inView(bx, by, size)) continue;
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo((ax + bx) / 2 + (by - ay) * 0.25, (ay + by) / 2 - (bx - ax) * 0.25, bx, by);
    }
    ctx.stroke();
    ctx.fillStyle = '#e0f2fe';
    for (const i of bases) {
      const [x, y] = on(atlas.at[i], view);
      if (!inView(x, y, size)) continue;
      ctx.beginPath();
      ctx.arc(
        x,
        y,
        Math.min(9, 1.2 + Math.log2(1 + atlas.children[i].length) * 0.28 * Math.sqrt(view.k)),
        0,
        2 * Math.PI,
      );
      ctx.fill();
    }
    const write = writer(ctx);
    if (selected >= 0) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (const i of chain) if (atlas.parent[i] >= 0) spoke(i);
      ctx.stroke();
      ctx.lineWidth = Math.max(0.3, Math.min(2, 60 / (1 + atlas.children[selected].length))); // hundreds would be a blot
      ctx.beginPath();
      for (const c of atlas.children[selected]) spoke(c);
      ctx.stroke();
      ctx.lineWidth = 2.5;
      const [x, y] = on(atlas.at[selected], view);
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, 2 * Math.PI);
      ctx.stroke();
      write(rows[selected][0], x, y - 16, 13, '#ffffff', true);
    }
    for (const i of known) {
      const reach = Math.sqrt(atlas.family[i]) * view.k;
      if (reach < 26) break; // sorted by family, so every one after it is smaller still
      const [x, y] = on(atlas.at[i], view);
      if (inView(x, y, size, 0))
        write(rows[i][0].split('/').pop()!, x, y, Math.min(17, 9 + reach / 40), '#ffffff', true);
    }
    if (view.k > 26)
      for (const [i, p] of atlas.at.entries()) {
        const [x, y] = on(p, view);
        if (inView(x, y, size, 0)) write(rows[i][0].split('/').pop()!, x, y + 9, 10, '#cbd5e1');
      }
  };
}
