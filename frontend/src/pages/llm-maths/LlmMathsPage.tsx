import './llm-maths.css';

/* The mathematics of large language models, as a path through the lab. It follows the shape of Jason Karpeles's book
   "The Mathematics of Large Language Models": foundations, architectures, attention in depth, generative models,
   scaling and alignment, and truth and abstention. Each topic links to the lab pages that teach it; the topics the lab
   does not cover yet are named, so the gaps are plain. The book's text is not reproduced here. */

type Lab = [label: string, href: string];
export interface Topic {
  name: string;
  what: string;
  labs: Lab[];
}
export interface Part {
  title: string;
  why: string;
  topics: Topic[];
}

export const PARTS: Part[] = [
  {
    title: 'Mathematical foundations',
    why: 'The tools every later part uses: vectors and matrices, probability, information, and how training finds weights.',
    topics: [
      {
        name: 'Linear algebra and calculus',
        what: 'Vectors, matrices, gradients and the chain rule behind backpropagation.',
        labs: [['Maths for machine learning', '/ml-maths']],
      },
      {
        name: 'Probability and information theory',
        what: 'Distributions, Bayes, entropy and cross-entropy, the loss a language model is trained on.',
        labs: [
          ['Probability and statistics', '/probability-stats'],
          ['Sampling', '/sampling'],
        ],
      },
      {
        name: 'Optimisation',
        what: 'Gradient descent, learning rates, Adam and the schedule of a training run.',
        labs: [
          ['Tuning', '/tuning'],
          ['Training', '/training'],
        ],
      },
      {
        name: 'Approximation and generalisation',
        what: 'Why a network can fit almost any function, and why bigger models can generalise better (double descent).',
        labs: [
          ['Deep learning', '/deep-learning'],
          ['Model evaluation', '/model-evaluation'],
        ],
      },
    ],
  },
  {
    title: 'Architectures',
    why: 'The shapes a network can take, and what each one is good at.',
    topics: [
      {
        name: 'Convolutional and recurrent networks',
        what: 'CNNs for images, RNNs and LSTMs for sequences, and why transformers replaced them for text.',
        labs: [
          ['Machine learning', '/ml'],
          ['Deep learning', '/deep-learning'],
        ],
      },
      {
        name: 'State-space models and Mamba',
        what: 'Sequence models that carry a fixed-size state instead of attending to every earlier token.',
        labs: [
          ['Machine learning', '/ml'],
          ['Understanding Deep Learning, chapter by chapter', '/deep-learning-book'],
        ],
      },
      {
        name: 'Transformers',
        what: 'Embeddings, attention, the feed-forward layers and the residual stream, end to end.',
        labs: [
          ['Transformer explainer', '/transformer'],
          ['Building an LLM', '/building'],
          ['Tokens', '/tokens'],
        ],
      },
      {
        name: 'Graph neural networks',
        what: 'Networks that pass messages along the edges of a graph.',
        labs: [['Deep learning', '/deep-learning']],
      },
    ],
  },
  {
    title: 'Attention in depth',
    why: 'The parts of a modern transformer that make it fast and long-context.',
    topics: [
      {
        name: 'Attention and positional encoding (RoPE)',
        what: 'Queries, keys and values, softmax over scaled dot products, and rotary position encoding.',
        labs: [
          ['Transformer explainer', '/transformer'],
          ['Transformer tricks', '/transformer-tricks'],
        ],
      },
      {
        name: 'FlashAttention and the KV cache',
        what: 'Computing attention without writing the full matrix to memory, and reusing keys and values between tokens.',
        labs: [
          ['Hardware', '/hardware'],
          ['Prompt caching', '/prompt-caching'],
          ['Context window', '/context-window'],
        ],
      },
      {
        name: 'Induction heads',
        what: 'The attention circuit that copies a pattern seen earlier in the context: a mechanism of in-context learning.',
        labs: [['Training', '/training']],
      },
      {
        name: 'Mixture of experts',
        what: 'Routing each token to a few of many feed-forward blocks, so a model can be large but cheap per token.',
        labs: [
          ['Transformer tricks', '/transformer-tricks'],
          ['What it takes to answer', '/what-it-takes'],
        ],
      },
    ],
  },
  {
    title: 'Generative models',
    why: 'The other ways to generate: images, audio and data, not only the next token.',
    topics: [
      {
        name: 'VAEs, GANs and normalising flows',
        what: 'Learning a latent space, a generator against a critic, and invertible maps with exact likelihoods.',
        labs: [
          ['Deep learning', '/deep-learning'],
          ['Understanding Deep Learning, chapter by chapter', '/deep-learning-book'],
        ],
      },
      {
        name: 'Diffusion models',
        what: 'Adding noise step by step and training a network to undo it.',
        labs: [['Deep learning', '/deep-learning']],
      },
    ],
  },
  {
    title: 'Scaling, reasoning and alignment',
    why: 'How big to train, how models reason at answer time, and how they are tuned to follow people.',
    topics: [
      {
        name: 'Scaling laws and compute-optimal training',
        what: 'How loss falls with parameters, data and compute, and the Chinchilla balance between them.',
        labs: [
          ['Building an LLM', '/building'],
          ['Training at scale', '/training-at-scale'],
        ],
      },
      {
        name: 'Interpretability',
        what: 'Looking inside a model: probes, attributions and features.',
        labs: [['Interpretability', '/interpretability']],
      },
      {
        name: 'Test-time search and reasoning',
        what: 'Spending more compute at answer time: thinking, sampling several answers and choosing between them.',
        labs: [['Reasoning models', '/reasoning-models']],
      },
      {
        name: 'Preference optimisation: RLHF, DPO and GRPO',
        what: 'Turning people’s preferences into training signal, with and without a separate reward model.',
        labs: [
          ['Preference tuning', '/preference-tuning'],
          ['Reinforcement learning', '/reinforcement-learning'],
        ],
      },
    ],
  },
  {
    title: 'Truth, error and abstention',
    why: 'Why models state wrong things with confidence, and when they should decline to answer.',
    topics: [
      {
        name: 'Hallucination, calibration and abstention',
        what: 'Confidence against accuracy, and the rule for when abstaining beats answering.',
        labs: [
          ['Abstention', '/abstention'],
          ['Confidence and calibration', '/confidence'],
          ['Evals', '/evals'],
        ],
      },
    ],
  },
];

/** Topics in the book that the lab does not teach yet: theory with little to try by hand. */
export const NOT_COVERED = [
  'Neural tangent kernels and mean-field theory',
  'Implicit bias and Rademacher complexity',
  'Optimal transport',
  'Neural ODEs, physics-informed networks and neural operators',
];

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
