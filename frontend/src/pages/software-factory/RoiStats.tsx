import { Link } from 'react-router';
import { pct } from '@/lib/format';
import type { FactoryMetrics } from '@/services/softwareFactoryService';
import { dollars } from './model';

/** Return on spend: what the factory's AI spend bought in shipped changes. Every ratio divides by what shipped, so the
 * attempts that never merged are charged to the ones that did, as a finance team would count them. */
export default function RoiStats({ m }: { m: FactoryMetrics }) {
  // Nothing to show on an older backend without the ratios, or before any change has finished.
  if (m.ship_rate === undefined || m.ship_rate === null) return null;
  return (
    <section className="sf-roi" aria-label="Return on spend">
      <h3>Return on spend</h3>
      <div className="stats">
        {(
          [
            [pct(m.ship_rate), 'ship rate: finished changes that merged and stayed'],
            [dollars(m.cost_per_merged_usd ?? null), 'cost per shipped change, failed and reverted attempts included'],
            [pct(m.change_failure_rate), 'change failure rate: shipped, then reverted'],
            [pct(m.wasted_share), 'of spend on changes that never shipped or were reverted'],
          ] as const
        ).map(([v, k]) => (
          <div className="stat" key={k}>
            <div className="v">{v}</div>
            <div className="k">{k}</div>
          </div>
        ))}
      </div>
      <p className="small muted">
        Spend is only half of a return. Set these against what the work would cost people, all in, with the{' '}
        <Link to="/delivery">ROI and total cost of ownership calculator</Link>; per-call spend by model and part of the
        lab is on the <Link to="/control-layer">control layer</Link>.
      </p>
    </section>
  );
}
