import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  aucByDensity,
  aucWithin,
  calibrate,
  calibrationBins,
  cohort,
  policy,
  YEARS,
  type Bin,
  type Model,
} from './cohort';
import './risk-prediction.css';

const pct = (v: number, digits = 0) => `${(v * 100).toFixed(digits)}%`;
const MODELS: { id: Model; name: string }[] = [
  { id: 'questionnaire', name: 'Questionnaire model (age, density, family history)' },
  { id: 'image', name: 'Image model (adds what the mammogram shows)' },
];
const OTHER_SITE = { incidence: 1.6, scannerNoise: 0.6 };

/** An AUC for a table: "n/a" when a group has no cancers, or no women without one, to compare. */
export const aucText = (v: number) => (Number.isNaN(v) ? 'n/a' : v.toFixed(2));

/** Women screened for each cancer found: "none found" when the group holds no cancers. */
export const perCancer = (offered: number, cancers: number) =>
  cancers > 0 ? String(Math.round(offered / cancers)) : 'none found';

/** Image-based cancer risk prediction, and the checks that decide whether a "years in advance" claim holds. */
export default function RiskPredictionPage() {
  return (
    <main className="page-risk-prediction">
      <p className="kicker">Building</p>
      <h1>Predicting Cancer Risk from Images</h1>
      <p className="lede">
        Deep learning models can read a mammogram that a radiologist called normal and estimate the chance of breast
        cancer in the next few years: MIT&apos;s 2019 model predicted five-year risk, and Mirai (2021) followed.
        Headlines say &ldquo;AI predicts cancer years in advance&rdquo;. This page builds an invented screening cohort
        in your browser and shows the checks that decide whether such a claim holds.
      </p>
      <p className="decides">
        <b>Helps you decide:</b> what to ask of a medical risk model before trusting it, and how its score should change
        who gets screened.
      </p>
      <p className="note">
        Every woman here is invented and every rate is illustrative. Nothing on this page is medical advice or a medical
        device; real risk models are regulated, and decisions about screening belong with clinicians.
      </p>
      <Prediction />
      <Screening />
      <OtherHospital />
      <Groups />
      <Checklist />
    </main>
  );
}

/** Detection against prediction: the share of first-year cancers already on the image, and what it does to the AUC. */
export function Prediction() {
  const [missed, setMissed] = useState(0.3);
  const women = useMemo(() => cohort({ missedShare: missed }), [missed]);
  const cancers = women.filter((w) => w.year > 0).length;
  return (
    <section className="card">
      <h2>Prediction, or detection a year late?</h2>
      <p>
        The model is trained on mammograms read as normal, each labelled with whether cancer was diagnosed in the years
        after. Some cancers found in the first year were already on that image and were missed. A model that spots them
        is detecting, not predicting, yet it scores as if it saw the future. The fair test is the five-year score, or
        the score with the first year left out.
      </p>
      <p>
        This cohort: <b>{women.length.toLocaleString()}</b> women, <b>{cancers}</b> cancers within {YEARS} years (
        {pct(cancers / women.length, 1)}).
      </p>
      <label className="rp-slider">
        First-year cancers already on the image: <b>{pct(missed)}</b>
        <input
          type="range"
          min={0}
          max={0.6}
          step={0.1}
          value={missed}
          onChange={(e) => setMissed(Number(e.target.value))}
        />
      </label>
      <table className="rp-table">
        <thead>
          <tr>
            <th>AUC, cancers within…</th>
            <th>1 year</th>
            <th>3 years</th>
            <th>5 years</th>
          </tr>
        </thead>
        <tbody>
          {MODELS.map((m) => (
            <tr key={m.id}>
              <td>{m.name}</td>
              {[1, 3, 5].map((y) => (
                <td key={y}>{aucText(aucWithin(women, m.id, y))}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">
        AUC is the chance that a woman who developed cancer scored higher than one who did not: 0.5 is a coin toss, 1 is
        perfect. Move the slider: the image model&apos;s one-year score climbs while its five-year score barely moves.
        The questionnaire model never sees the image, so it does not change.
      </p>
    </section>
  );
}

/** Who gets extra screening: the top share by each model's score, against offering it at random. */
export function Screening() {
  const [top, setTop] = useState(0.1);
  const women = useMemo(() => cohort(), []);
  const rows = MODELS.map((m) => ({ ...m, p: policy(women, m.id, top) }));
  const atRandom = top; // at random, a group holds its share of the cancers
  return (
    <section className="card">
      <h2>Who is offered extra screening?</h2>
      <p>
        A risk score is only worth having if it changes a decision. Here the highest-scoring women are offered extra
        screening (an MRI, say). A better model puts more of the coming cancers in that group, so fewer women are
        screened for each cancer found.
      </p>
      <label className="rp-slider">
        Offer it to the top <b>{pct(top)}</b>
        <input
          type="range"
          min={0.05}
          max={0.4}
          step={0.05}
          value={top}
          onChange={(e) => setTop(Number(e.target.value))}
        />
      </label>
      <table className="rp-table">
        <thead>
          <tr>
            <th>Chosen by</th>
            <th>Women offered</th>
            <th>Of the five-year cancers, in the group</th>
            <th>Women screened per cancer</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>At random (expected, not counted)</td>
            <td>{rows[0].p.offered.toLocaleString()}</td>
            <td>{pct(atRandom)}</td>
            <td>{perCancer(rows[0].p.offered, atRandom * rows[0].p.cancers)}</td>
          </tr>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td>{r.p.offered.toLocaleString()}</td>
              <td>
                {pct(r.p.share)} ({r.p.cancersInGroup} of {r.p.cancers})
              </td>
              <td>{perCancer(r.p.offered, r.p.cancersInGroup)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** A calibration chart: predicted against observed five-year risk, by tenth of the cohort. */
export function Calibration({ bins, label }: { bins: Bin[]; label: string }) {
  const top = Math.max(...bins.flatMap((b) => [b.predicted, b.observed]), 0.01);
  const x = (v: number) => 20 + (v / top) * 270;
  const y = (v: number) => 290 - (v / top) * 270;
  return (
    <figure className="rp-chart">
      <svg viewBox="0 0 300 300" role="img" aria-label={label}>
        <line x1={x(0)} y1={y(0)} x2={x(top)} y2={y(top)} className="rp-diagonal" />
        <line x1={x(0)} y1={y(0)} x2={x(top)} y2={y(0)} className="rp-axis" />
        <line x1={x(0)} y1={y(0)} x2={x(0)} y2={y(top)} className="rp-axis" />
        {bins.map((b, i) => (
          <circle key={i} cx={x(b.predicted)} cy={y(b.observed)} r={4} className="rp-point" />
        ))}
        <text x={150} y={299} textAnchor="middle" className="rp-label">
          predicted five-year risk
        </text>
        <text x={10} y={150} textAnchor="middle" transform="rotate(-90 10 150)" className="rp-label">
          observed
        </text>
      </svg>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

/** The same model at another hospital: different incidence, a different scanner, and recalibrating to the new site. */
export function OtherHospital() {
  const [model, setModel] = useState<Model>('image');
  const [recalibrated, setRecalibrated] = useState(false);
  const { home, other, homeRisk, otherRisk } = useMemo(() => {
    const homeCohort = cohort();
    const otherCohort = cohort({ seed: 99, site: OTHER_SITE });
    return {
      home: homeCohort,
      other: otherCohort,
      homeRisk: { questionnaire: calibrate(homeCohort, 'questionnaire'), image: calibrate(homeCohort, 'image') },
      otherRisk: { questionnaire: calibrate(otherCohort, 'questionnaire'), image: calibrate(otherCohort, 'image') },
    };
  }, []);
  const risk = recalibrated ? otherRisk[model] : homeRisk[model];
  const bins = calibrationBins(other, model, risk);
  const mean = (b: Bin[], k: 'predicted' | 'observed') => b.reduce((s, v) => s + v[k], 0) / b.length;
  return (
    <section className="card">
      <h2>The same model at another hospital</h2>
      <p>
        A score is ranked by AUC but used as a risk: &ldquo;a 4% chance in five years&rdquo; has to mean 4%. The model
        was fitted at one hospital; the second has more cancers and a different scanner. Points on the diagonal are
        right; points above it mean the model says too little.
      </p>
      <div className="rp-controls">
        <label>
          Model{' '}
          <select value={model} onChange={(e) => setModel(e.target.value as Model)}>
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="rp-check">
          <input type="checkbox" checked={recalibrated} onChange={(e) => setRecalibrated(e.target.checked)} />
          Recalibrate to the second hospital&apos;s own outcomes
        </label>
      </div>
      <div className="rp-charts">
        <Calibration
          bins={calibrationBins(home, model, homeRisk[model])}
          label={`Where it was fitted: AUC ${aucWithin(home, model, YEARS).toFixed(2)}`}
        />
        <Calibration
          bins={bins}
          label={`Second hospital: AUC ${aucWithin(other, model, YEARS).toFixed(2)}, predicted ${pct(
            mean(bins, 'predicted'),
            1,
          )} against ${pct(mean(bins, 'observed'), 1)} observed`}
        />
      </div>
      <p className="muted">
        Recalibrating fixes the level of risk but not the ranking: the AUC stays lower where the scanner reads the image
        less well. That needs the model checked, and perhaps retrained, on the new hospital&apos;s images.
      </p>
    </section>
  );
}

/** Five-year AUC by breast density: does the model work as well for every group, and how sure is each number? */
export function Groups() {
  const women = useMemo(() => cohort(), []);
  const rows = aucByDensity(women, 'image');
  return (
    <section className="card">
      <h2>Does it work as well for everyone?</h2>
      <p>
        Dense breasts hide cancers on a mammogram and raise the risk of them, so a model has to be checked group by
        group. A group with few women gives a number that moves a lot from one sample to the next: always report how
        many cancers each figure rests on.
      </p>
      <table className="rp-table">
        <thead>
          <tr>
            <th>Density</th>
            <th>Women</th>
            <th>Cancers</th>
            <th>Image model AUC (five years)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.density}>
              <td>{r.density}</td>
              <td>{r.women.toLocaleString()}</td>
              <td>{r.cancers}</td>
              <td>{aucText(r.auc)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** What to ask before believing a "predicts cancer years in advance" headline. */
export function Checklist() {
  return (
    <section className="card">
      <h2>Before you believe the headline</h2>
      <ol>
        <li>
          <b>Which horizon?</b> A one-year AUC can be early detection. Ask for the score at three and five years, or
          with the first year left out.
        </li>
        <li>
          <b>Against what?</b> Compare with the questionnaire models already in use, on the same women.
        </li>
        <li>
          <b>Somewhere else?</b> External validation at other hospitals, scanners and populations, with calibration as
          well as AUC.
        </li>
        <li>
          <b>For whom?</b> Results by density, age and ethnicity, with the number of cancers behind each.
        </li>
        <li>
          <b>Does it change outcomes?</b> A good score is not yet a benefit: that needs a trial showing that screening
          by risk finds cancers earlier without too many extra recalls and biopsies.
        </li>
        <li>
          <b>Is it cleared for use?</b> Software that informs a clinical decision is a medical device (UKCA or CE in the
          UK, FDA in the US), with a person accountable for each decision.
        </li>
      </ol>
      <p>
        Related pages: <Link to="/scan-explainer">scan explainer</Link> (a language model describing one image),{' '}
        <Link to="/model-evaluation">evaluating models honestly</Link>,{' '}
        <Link to="/interpretability">interpretability and fairness</Link>,{' '}
        <Link to="/brain-check">brain health check</Link>.
      </p>
    </section>
  );
}
