import { useState } from 'react';
import { dense, elementwise, maskCounts, paired, sampleActivations, vrSparseQuant, type Encoding } from './sparsequant';

const START = [0.31, -2.9, 0.12, 0.64, -0.45, 0.08, 3.6, -0.27];
const CELL_TITLE = { a1: 'first stream (coarse grid)', a2: 'second stream (fine grid)', both: 'both streams' };

function Row({ e, u }: { e: Encoding; u: number[] }) {
  return (
    <tr>
      <th scope="row">{e.name}</th>
      {e.values.map((v, i) => (
        <td
          key={i}
          className={`lr-q ${e.kept[i] ?? 'none'}${i === 3 ? ' gap' : ''}`}
          title={e.kept[i] ? `${CELL_TITLE[e.kept[i]!]}: ${v} for ${u[i]}` : `dropped: ${u[i]}`}
        >
          {e.kept[i] ? Number(v.toFixed(2)) : '·'}
        </td>
      ))}
      <td className="mono">{(e.error * 100).toFixed(1)}%</td>
    </tr>
  );
}

/**
 * Eight activations stored four ways in 4-bit floats: dense, Blackwell's paired 4:8, Rubin's elementwise 2:4, and
 * VR-SparseQuant's two streams. Each row shows what is kept, the value stored, and the error left.
 */
export default function QuartetFigure({ random = Math.random }: { random?: () => number }) {
  const [u, setU] = useState(START);
  const [p, setP] = useState(0.25);
  const counts = maskCounts();
  const rows = [dense(u), paired(u), elementwise(u), vrSparseQuant(u, p)];

  return (
    <div className="lr-quartets">
      <div className="table-wrap">
        <table className="t small">
          <thead>
            <tr>
              <th>Stored as</th>
              {u.map((_, i) => (
                <th key={i} className={i === 3 ? 'gap' : undefined}>
                  {i + 1}
                </th>
              ))}
              <th>Error</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Activation (16-bit)</th>
              {u.map((x, i) => (
                <td key={i} className={`mono${i === 3 ? ' gap' : ''}`}>
                  {x}
                </td>
              ))}
              <td />
            </tr>
            {rows.map((e) => (
              <Row key={e.name} e={e} u={u} />
            ))}
          </tbody>
        </table>
      </div>
      <ul className="lr-legend small" aria-label="Key">
        <li>
          <i className="lr-q-key a1" />
          first stream, coarse grid
        </li>
        <li>
          <i className="lr-q-key a2" />
          second stream, fine grid
        </li>
        <li>
          <i className="lr-q-key both" />
          both: the second corrects the first
        </li>
        <li>· dropped</li>
      </ul>
      <div className="lr-row">
        <button className="btn small" onClick={() => setU(sampleActivations(random))}>
          New values
        </button>
        <label className="small">
          Fine grid p{' '}
          <select value={p} onChange={(e) => setP(Number(e.target.value))}>
            {[0.25, 0.4, 0.5, 0.85].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="small muted">
        Over eight values, paired 4:8 allows {counts.paired} masks and elementwise 2:4 allows {counts.elementwise}, so
        each quartet can keep its own two largest. Two streams store four FP4 values per quartet on two grids: the first
        holds what is too large for the fine grid, the second fills a gap or corrects the first.
      </p>
    </div>
  );
}
