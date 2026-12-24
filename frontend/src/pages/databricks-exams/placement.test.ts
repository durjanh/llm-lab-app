import { describe, expect, it } from 'vitest';

import { GUIDES } from './exams';
import { place } from './placement';

/* Where each objective is placed: the rules on wording that review found wrong, the fallback by section, and a
   snapshot of every objective's place, so a changed rule shows in the diff exactly which objectives it moved. */

describe('placing an objective', () => {
  it('sends ideas the lab runs to their pages, and platform features to a workspace', () => {
    expect(
      place('Explain the role of re-ranking in the information retrieval process', 'Data Preparation'),
    ).toMatchObject({
      status: 'run',
      labs: [['Embeddings and RAG: the reranker', '/embeddings'], expect.anything()],
    });
    expect(place('Use SHAP values to explain individual model predictions', 'Model Development').labs[0][1]).toBe(
      '/interpretability#shapley',
    );
    expect(place('Select model tasks to accomplish a given business requirement', 'Design Applications').status).toBe(
      'explained',
    );
    expect(place('Deploy Declarative Automation Bundles to promote Lakeflow Jobs', 'Implementing CI/CD').status).toBe(
      'product',
    );
  });

  it('does not match a word inside another one, or the same word used for something else', () => {
    // found in review: "ROC" matched "processing", Spark's executor memory matched agent memory, a Delta table's
    // compaction matched context compaction, and a Genie space's instructions matched the prompting rule
    expect(place('Apply window functions to process large datasets', 'Data Manipulation').labs[0][1]).not.toContain(
      '/model-evaluation',
    );
    expect(place('Understand spark.executor/driver.memory', 'Data Transformation').labs[0][1]).toBe(
      '/data-integration',
    );
    expect(place('Diagnose out-of-memory issues', 'Troubleshooting').status).toBe('product');
    expect(place('Design table layouts with file compaction', 'Data Modeling').labs[0][1]).toBe(
      '/data-integration#lakehouse',
    );
    expect(
      place('Create Genie spaces with sample questions and domain-specific instructions', 'Genie').labs[0][1],
    ).toBe('/genie');
    expect(place('Apply Change Data Feed to expose row-level changes', 'Cost').labs[0][1]).toBe(
      '/data-integration#streaming',
    );
    expect(place('Select an embedding model context length based on source documents', 'Development').labs[0][1]).toBe(
      '/embeddings#context-length',
    );
  });

  it('sends Genie spaces and dashboards to /genie, and keeps what only Databricks has as a platform feature', () => {
    const at = (text: string) => {
      const t = place(text, 'Genie');
      return [t.status, t.labs.map((l) => l[1])];
    };
    expect(at('Create Genie Agents (Genie spaces) by defining sample questions and trusted assets')).toEqual(['run', ['/genie', '/data-agent']]);
    expect(at('Assign permissions via the UI and distribute Genie Agents')).toEqual(['product', ['/genie']]);
    expect(at('Enable multi-agent systems to leverage Genie Spaces or conversational API')[0]).toBe('part');
    expect(at('Utilize Genie Code (Databricks Assistant) within a Notebook')).toEqual(['part', ['/data-agent', '/genie']]);
    expect(at('Use Unity Catalog metadata to describe datasets')).toEqual(['part', ['/data-agent']]);
    expect(at('Build dashboards using AI/BI Dashboards, with widgets')).toEqual(['part', ['/genie', '/data-agent']]);
    expect(at('Schedule an automatic dashboard refresh')).toEqual(['product', ['/genie', '/data-agent']]);
  });

  it('sends extraction, cleaning, chunking and context length to the sections of /embeddings that run them', () => {
    const at = (text: string) => {
      const t = place(text, 'Data Preparation');
      return [t.status, t.labs[0][1]];
    };
    expect(at('Filter extraneous content in source documents that degrades quality')).toEqual([
      'run',
      '/embeddings#cleaning',
    ]);
    expect(at('Choose the appropriate Python package to extract document content from provided source data')).toEqual([
      'explained',
      '/embeddings#extraction',
    ]);
    expect(at('Design retrieval systems using advanced chunking strategies')).toEqual([
      'run',
      '/embeddings#chunking-strategies',
    ]);
    expect(at('Select a chunking strategy given document structure, embedding model context length and queries')).toEqual([
      'run',
      '/embeddings#context-length',
    ]);
    // An agent's own context length is about compaction, not the embedding model.
    expect(at('Identify the point at which context length is causing measurable degradation')[1]).not.toMatch(
      /^\/embeddings/,
    );
  });

  it('falls back to the pages for its section, and to the platform pages when the section matches nothing', () => {
    expect(place('Describe Photon', 'Analyzing Queries')).toEqual({
      status: 'product',
      labs: [['Data agent: SQL over a semantic model', '/data-agent']],
    });
    expect(place('Describe Photon', 'Something else').labs.map((l) => l[1])).toEqual([
      '/data-integration#lakehouse',
      '/multicloud',
    ]);
  });
});

it('places the objectives review found in the wrong place', () => {
  // found in review: retraining went to the drift rule, GDPR deletion to text redaction, and Spark streaming to a
  // section that does not teach it with no word saying so
  expect(place('Implement automated retraining workflows triggered by data drift detection', 'MLOps').labs[0][1]).toBe(
    '/mlops#retrain',
  );
  expect(place('Implement a data purging strategy for GDPR right-to-erasure', 'Security')).toMatchObject({
    status: 'product',
    labs: [[expect.any(String), '/data-integration#lakehouse']],
  });
  expect(place('Perform Streaming Deduplication with watermarks', 'Structured Streaming').note).toMatch(
    /Structured Streaming itself .* practised in Databricks/,
  );
});

it('places the objectives the second review found in the wrong place', () => {
  // found in review: "upstream" matched the streaming rule, a list of Spark's modules went to streaming because it
  // names Structured Streaming, and distributed tuning was marked as run here
  expect(
    place('Use the Lakeflow Jobs UI to monitor pipeline health and spot upstream blockers', 'Troubleshooting')
      .labs[0][1],
  ).toBe('/llmops#pipeline');
  expect(
    place(
      'Identify the features of the Apache Spark Modules, including Spark SQL and Structured Streaming',
      'Architecture',
    ).labs[0][1],
  ).toBe('/data-integration#lakehouse');
  expect(place('Perform distributed hyperparameter tuning using Optuna', 'Scaling').status).toBe('part');
  expect(
    place('Perform random or grid search as a method for tuning hyperparameters', 'Model Development').status,
  ).toBe('run');
});

it('places every objective in every guide where the snapshot says', () => {
  const placed = GUIDES.flatMap((g) =>
    g.sections.flatMap((s, i) =>
      s.objectives.map((o, j) => {
        const p = place(o.text, s.name);
        return `${g.id} ${i + 1}.${j + 1} ${p.status}: ${p.labs.map((l) => l[1]).join(' ')}`;
      }),
    ),
  );
  expect(placed).toHaveLength(352);
  expect(placed.join('\n')).toMatchSnapshot();
});
