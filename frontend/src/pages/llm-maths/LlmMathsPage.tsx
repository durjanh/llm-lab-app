import { NOT_COVERED, PARTS } from './parts';
import './llm-maths.css';

export default function LlmMathsPage() {
  const count = PARTS.reduce((n, p) => n + p.topics.length, 0);
  return (
    <main className="page-llm-maths">
      <div className="kicker">Foundations · A reading path</div>
      <h1>The mathematics of large language models</h1>
      <p className="lede">
        A path through the lab in the order of Jason Karpeles&apos;s book{' '}
        <a
          href="https://www.lulu.com/shop/jason-karpeles/the-mathematics-of-large-language-models/hardcover/product-e7qvezw.html"
          target="_blank"
          rel="noreferrer"
        >
          <i>The Mathematics of Large Language Models</i>
        </a>
        : {count} topics in six parts, each linked to the lab pages where you can try it. Read the book for the
        derivations and proofs; use these pages to see each idea work.
      </p>
      <ol className="lm-parts">
        {PARTS.map((p) => (
          <li key={p.title} className="lm-part">
            <h2>{p.title}</h2>
            <p className="muted">{p.why}</p>
            <ul className="lm-topics">
              {p.topics.map((t) => (
                <li key={t.name}>
                  <b>{t.name}.</b> {t.what}
                  <div className="small lm-labs">
                    {t.labs.map(([label, href], i) => (
                      <span key={href}>
                        {i > 0 && ' · '}
                        <a href={href}>{label}</a>
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
      <section className="lm-gaps">
        <h2>Not in the lab</h2>
        <p>
          The book also covers learning theory and scientific machine learning that the lab does not teach. They are
          mostly proofs and derivations, with little to try by hand:
        </p>
        <ul>
          {NOT_COVERED.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </section>
    </main>
  );
}
