import { useEffect, useState } from 'react';
import { startingModel } from '@/lib/models';
import { statusService } from '@/services/statusService';
import { AtlasSection } from './AtlasSection';
import { CodeMapSection } from './CodeMapSection';
import { SentimentLab } from './SentimentLab';
import './software-eras.css';

/* Lab 128: Software 1.0, 2.0 and 3.0, in Andrej Karpathy's terms. One job done by each, then a map of the first two,
   with the third lighting up where it has spread. Only the prompt and the country names need the backend. */

const ERAS = [
  ['1.0', 'Code', 'a computer', 'since the 1940s', 'A person writes every step.'],
  [
    '2.0',
    'Weights',
    'a neural network',
    'from about 2012',
    'A person collects examples, and training finds the weights. Each network does one job.',
  ],
  [
    '3.0',
    'Prompts',
    'a language model',
    'from about 2019',
    'A person says what they want, in English. One network does many jobs, so it can be programmed.',
  ],
];

export default function SoftwareErasPage() {
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  useEffect(() => {
    statusService
      .status()
      .then((s) => {
        const offered = s.models ?? [];
        setModels(offered);
        setModel(startingModel(s.default_model, offered));
      })
      .catch(() => undefined); // no backend, as on the public site: the page says what needs one
  }, []);

  return (
    <main className="page-software-eras">
      <div className="kicker">Building · Software 1.0, 2.0 and 3.0</div>
      <h1>Code, weights and prompts: three ways to program</h1>
      <p className="lede">
        Andrej Karpathy describes software in three generations, by what you write to make the machine do something. Try
        the same job in each, then see maps of the first two, and where the third has reached.
      </p>
      <ol className="se-eras">
        {ERAS.map(([n, what, runs, when, how]) => (
          <li key={n} className="card">
            <b>Software {n}</b>
            <span className="se-what">{what}</span>
            <span className="small">
              programs {runs}, {when}
            </span>
            <span className="small muted">{how}</span>
          </li>
        ))}
      </ol>
      <h2>One job, three programs: is this review positive?</h2>
      <SentimentLab models={models} model={model} onModel={setModel} />
      <CodeMapSection model={model} />
      <AtlasSection />
      <section className="card">
        <h2>What to take from it</h2>
        <ul>
          <li>
            <b>The three work together.</b> This page is code; the classifier is weights; the hard reviews needed a
            prompt. Real systems use all three: code for what must be exact, trained weights for what is measured and
            done often, and a prompt for what is easier to describe than to label.
          </li>
          <li>
            <b>Each moves the work somewhere else.</b> From writing rules, to collecting examples, to saying clearly
            what you want and checking what comes back. A prompt is quick to change and hard to be sure of, so it needs
            tests as much as code does.
          </li>
          <li>
            <b>There is no map of Software 3.0.</b> Prompts are rarely published as projects are, and rarely say what
            they came from. What shows is where they have arrived: turn on the gold layer.
          </li>
        </ul>
      </section>
    </main>
  );
}
