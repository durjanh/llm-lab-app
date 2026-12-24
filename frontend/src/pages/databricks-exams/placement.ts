import type { Link, Status, Task } from '../claude-architect/examMap';

/* Where the lab practises each Databricks objective, decided by its wording: the first rule that matches wins, and an
   objective no rule matches is practised in Databricks, linked to the closest pages for its section. Ideas the lab runs
   or explains (retrieval, evaluation, guardrails, tuning, the medallion layers) are matched to their pages; features
   only Databricks has come first. placement.test.ts keeps a snapshot of where every objective lands, so a changed rule
   shows exactly which objectives it moved. */

const DI = '/data-integration',
  MLO = '/mlops',
  LLMO = '/llmops',
  EV = '/model-evaluation',
  PS = '/probability-stats',
  GENIE = '/genie';
const GENIE_SPACE = 'Genie: a space with instructions, sample questions, trusted queries, feedback and benchmarks';

const MULTICLOUD: Link = ['One AI architecture on three clouds (Databricks)', '/multicloud'];
const PLATFORM: Link[] = [['Data integration: the lakehouse and where Databricks fits', `${DI}#lakehouse`], MULTICLOUD];

/** A rule: the objective's wording, what the lab does about it, where, and what is missing. First match wins. */
type Rule = [RegExp, Status, Link[], string?];

// Ideas the lab runs or explains, whatever platform the guide names; features only Databricks has come first.
const RULES: Rule[] = [
  // The platform itself
  [/core components of the Databricks|Databricks product stack|ML runtimes/i, 'product', PLATFORM],
  [
    /Agent Bricks/i,
    'product',
    [
      ['Agent types', '/agent-types'],
      ['Agent workflows: a supervisor over other agents', '/workflows'],
    ],
  ],
  [/ai_query|AI functions/i, 'product', [['Structured extraction: many documents in one batch', '/extraction#batch']]],
  [
    /user facing interface/i,
    'product',
    [
      ['Voice agent', '/voice-agent'],
      ['Support desk agent', '/support-desk'],
    ],
  ],
  [/into Delta Lake tables/i, 'product', [['Vector database: chunks stored with their vectors', '/vector-db']]],
  [
    /Genie Code|Databricks Assistant/i,
    'part',
    [
      ['Data agent: a model that writes SQL over a semantic model, step by step', '/data-agent'],
      ['Genie: SQL written at run time over curated views', GENIE],
    ],
    'The assistant inside the notebook and SQL editor is practised in Databricks.',
  ],
  [
    /(permissions|distribute).*Genie/i,
    'product',
    [[GENIE_SPACE, GENIE]],
  ],
  [
    /Genie Spaces or conversational API/i,
    'part',
    [
      [GENIE_SPACE, GENIE],
      ['Agent workflows: a supervisor over other agents', '/workflows'],
    ],
    'Here Genie is a page; calling a space from another agent through the conversational API is practised in Databricks.',
  ],
  [
    /Genie|trusted SQL|Unity Catalog objects/i,
    'run',
    [
      [GENIE_SPACE, GENIE],
      ['Data agent: a semantic model compiled to SQL', '/data-agent'],
    ],
  ],
  [
    /Unity Catalog metadata/i,
    'part',
    [['Data agent: a model that writes SQL over a semantic model, step by step', '/data-agent']],
    'Genie spaces themselves are practised in Databricks.',
  ],
  [
    /CI\/CD best practices/i,
    'explained',
    [
      ['LLMOps: what changes and how each is versioned', `${LLMO}#versions`],
      ['LLMOps: the release pipeline', `${LLMO}#pipeline`],
    ],
  ],
  [
    /CI\/CD|Git folders|Asset Bundles|Declarative Automation Bundles|Databricks CLI/i,
    'product',
    [
      ['LLMOps: the same pipeline in GitHub Actions and Azure DevOps', `${LLMO}#yaml`],
      ['LLMOps: the release pipeline', `${LLMO}#pipeline`],
    ],
  ],

  // Agents, tools and context
  [
    /business requirement|business use case/i,
    'explained',
    [
      ['20 AI engineering concepts', '/ai-engineering'],
      ['Agent types: which kind of system a task needs', '/agent-types'],
    ],
  ],
  [
    /\bMCP\b|progressive disclosure|progressive-disclosure|tool descriptions|tool access|tools registered/i,
    'run',
    [
      ['MCP servers', '/mcp'],
      ['Agents and tools', '/agents'],
    ],
  ],
  [
    /multi-?agent|sub-agent|orchestrating agent|coordinating agent|agent boundaries/i,
    'run',
    [
      ['Agent workflows: orchestrator, handoff, group chat and Magentic', '/workflows'],
      ['Agent types', '/agent-types'],
    ],
  ],
  [
    /reasoning mode|extended thinking/i,
    'run',
    [
      ['Reasoning models', '/reasoning-models'],
      ['Model, effort and cost', '/effort-and-cost'],
    ],
  ],
  [
    /compaction prompt|compacted|compaction \(|safe to remove during compaction|trimming|raw tool outputs|context window|context length is|context saturation/i,
    'run',
    [
      ['Compressing chat history: nine methods compared turn by turn', '/history-compression'],
      ['Context and cost', '/context'],
    ],
  ],
  [
    /context management|context failure|context poisoning|context elements|context propagation|attention budget|context pollution|shared context/i,
    'explained',
    [
      ['Compressing chat history', '/history-compression'],
      ['Agent memory', '/agent-memory'],
      ['Context and cost', '/context'],
    ],
  ],
  [
    /few-shot/i,
    'run',
    [
      ['Prompting: few-shot measured on a test set', '/prompting'],
      ['Structured extraction: few-shot examples', '/extraction#few-shot'],
    ],
  ],
  [
    /prompt version|prompt lifecycle/i,
    'explained',
    [['LLMOps: what changes and how each is versioned', `${LLMO}#versions`]],
    'The prompt registry in MLflow is practised in Databricks.',
  ],
  [
    /system prompt|design a prompt|augment a prompt|create a prompt/i,
    'run',
    [
      ['Prompting lab', '/prompting'],
      ['Structured extraction: a schema and validation with retries', '/extraction'],
    ],
  ],
  [
    /agent memor|memories|memory (source|system|architecture)|Lakebase|scratchpad|persistent datastore|state object/i,
    'part',
    [
      ['Agent memory: what is kept, retrieved, compressed and forgotten', '/agent-memory'],
      ['Compressing chat history', '/history-compression'],
    ],
    'Memory here is kept in files; a Lakebase (Postgres) store is practised in Databricks.',
  ],
  [
    /long-horizon|long-running/i,
    'explained',
    [
      ['Inside Claude Code: a long-running agent', '/claude-code-inside'],
      ['Compressing chat history', '/history-compression'],
    ],
  ],
  [
    /tools? that gather|order tools|chain components|chain using|simple chain|LangChain|Agent Framework for/i,
    'part',
    [
      ['Agents and tools: the tool-use loop step by step', '/agents'],
      ['Agent framework examples (LangGraph, LangChain and others)', '/agent-frameworks'],
    ],
    'Logging the chain or agent as an MLflow model is practised in Databricks.',
  ],

  // Safety and governance of AI
  [
    /guard ?rails?|malicious user inputs/i,
    'run',
    [
      ['Guardrails and content safety', '/guardrails'],
      ['Prompt injection challenge', '/injection'],
      ['Adversarial testing', '/red-team'],
    ],
  ],
  [
    /problematic text/i,
    'run',
    [
      ['Guardrails: PII redaction', '/guardrails'],
      ['AI control layer: masking emails and phone numbers', '/control-layer'],
    ],
  ],
  [
    /legal|licensing/i,
    'explained',
    [
      ['EU AI Act checker', '/eu-ai-act'],
      ['Interpretability: model cards and datasheets', '/interpretability'],
    ],
  ],

  // LLM evaluation, monitoring and cost
  [
    /judges|Scorers|SME feedback|evaluate agent|quantitative evaluation|best model for a given task|best LLM|qualitatively assess|experiment results across/i,
    'run',
    [
      ['Eval harness: code checks and judge rubrics, run against each other', '/eval-harness'],
      ['Evals lab', '/evals'],
      ['Quality, cost and time: Pareto frontiers', '/pareto'],
    ],
    'MLflow evaluation, its scorers and the review app are practised in Databricks.',
  ],
  [
    /LLM costs|rate limiting|AI Gateway/i,
    'part',
    [
      ['AI control layer: budgets, rate limits and routing on every call', '/control-layer'],
      ['Rate limits and resilience', '/resilience'],
    ],
    'AI Gateway’s inference and usage tables are practised in Databricks.',
  ],
  [
    /inference logging|inference tables|Agent Monitoring|metrics to monitor|evaluation and monitoring phases/i,
    'part',
    [
      ['Monitoring and traces', '/observability'],
      ['Tracing, KQL and alerts', '/tracing'],
    ],
    'Inference tables and MLflow traces are practised in Databricks.',
  ],

  // Retrieval and RAG
  [
    /re-?rank/i,
    'run',
    [
      ['Embeddings and RAG: the reranker', '/embeddings'],
      ['Vector database', '/vector-db'],
    ],
  ],
  [
    /embedding model context length|context length based on source/i,
    'run',
    [
      ['Embeddings and RAG: an embedding model’s context length, measured', '/embeddings#context-length'],
      ['Embeddings and RAG: chunking strategies compared', '/embeddings#chunking-strategies'],
    ],
  ],
  [
    /chunk/i,
    'run',
    [
      ['Embeddings and RAG: five chunking strategies scored on the same questions', '/embeddings#chunking-strategies'],
      ['Vector database: chunks cut under their headings', '/vector-db'],
      ['Search ingestion and relevance', '/search-pipeline'],
    ],
  ],
  [
    /retrieval (performance|quality|failure)|evaluate retrieval/i,
    'run',
    [
      [
        'Search ingestion: keyword, vector, hybrid and semantic search scored on labelled questions',
        '/search-pipeline',
      ],
      ['Embeddings and RAG: Hit@k and MRR for five chunking strategies', '/embeddings#chunking-strategies'],
    ],
  ],
  [
    /vector search|AI Search/i,
    'part',
    [
      ['Vector database: an HNSW index, filters and hybrid search on pgvector', '/vector-db'],
      ['Embeddings and RAG', '/embeddings'],
    ],
    'The same ideas run here on PostgreSQL with pgvector; a Vector Search index that follows a Delta table is practised in Databricks.',
  ],
  [
    /embedding model/i,
    'run',
    [
      ['Embeddings and RAG', '/embeddings'],
      ['Vector database', '/vector-db'],
    ],
  ],
  [
    /extraneous content|boilerplate/i,
    'run',
    [
      ['Embeddings and RAG: filtering headers, footers and page furniture', '/embeddings#cleaning'],
      ['Search ingestion and relevance', '/search-pipeline'],
    ],
  ],
  [
    /\bRAG\b|source documents|pre-inference retrieval|just-in-time/i,
    'run',
    [
      ['Embeddings and RAG: RAG, CAG and reading everything compared', '/embeddings'],
      ['Vector database: answers that cite their chunks', '/vector-db'],
      ['GraphRAG', '/graphrag'],
    ],
  ],
  [
    /extract document content/i,
    'explained',
    [
      ['Embeddings and RAG: which Python package for which source', '/embeddings#extraction'],
      ['Search ingestion: every format through Content Understanding', '/search-pipeline'],
    ],
  ],
  [
    /model hub|model cards/i,
    'explained',
    [
      ['Benchmarks', '/benchmarks'],
      ['Software 1.0, 2.0 and 3.0: the Hugging Face atlas', '/software-eras'],
    ],
  ],

  // Classic machine learning
  [/SHAP/, 'run', [['Interpretability: exact Shapley values with a waterfall', '/interpretability#shapley']]],
  [/feature importance/i, 'run', [['Interpretability: permutation importance', '/interpretability#importance']]],
  [
    /bronze|silver|gold|medallion|data cleaning|quality checks|validation rules|expectations/i,
    'run',
    [['Data integration: tickets through bronze, silver and gold, with quality rules', `${DI}#lakehouse`]],
    'Lakeflow Declarative Pipelines and their expectations are practised in Databricks.',
  ],
  [
    /summary statistics on a Spark|data summaries/i,
    'part',
    [['Probability and statistics: summaries', `${PS}#summaries`]],
    'Spark’s .summary() and dbutils are practised in Databricks.',
  ],
  [
    /outliers/i,
    'run',
    [['Probability and statistics: the IQR and z rules on an outlier', `${PS}#rules`]],
    'The rules run here in the browser; the same filter on a Spark DataFrame is practised in Databricks.',
  ],
  [/imput/i, 'run', [['Probability and statistics: missing data and three fixes', `${PS}#missing`]]],
  [
    /one-hot|log scale|categorical or continuous|two categorical/i,
    'product',
    [
      ['Probability and statistics', PS],
      ['Machine learning algorithms', '/ml'],
    ],
  ],
  [/imbalance/i, 'run', [['Evaluating models: undersampling, oversampling and class weights', `${EV}#imbalance`]]],
  [/cross-validation/i, 'run', [['Evaluating models: k-fold, repeated and nested cross-validation', `${EV}#cv`]]],
  [/bias variance|model complexity/i, 'run', [['Evaluating models: learning and complexity curves', `${EV}#curves`]]],
  [
    /classification metrics|appropriate metric|\bROC\b/,
    'run',
    [['Evaluating models: a threshold, the confusion matrix, F1 and ROC', `${EV}#threshold`]],
  ],
  [
    /regression metrics/i,
    'part',
    [['Probability and statistics: least squares and residuals', `${PS}#regression`]],
    'Not here: RMSE, MAE and R-squared side by side.',
  ],
  [
    /distributed hyperparameter|\bRay\b|Parallelize single node/,
    'part',
    [
      [
        'Hyperparameter tuning: grid, random, successive halving and Bayesian optimisation, with Optuna code',
        '/tuning',
      ],
    ],
    'The search runs here one trial at a time; spreading the trials over a cluster is practised in Databricks.',
  ],
  [
    /Optuna|grid search|random or grid|hyperparameter tuning|tuning hyperparameters/,
    'run',
    [['Hyperparameter tuning: grid, random, successive halving and Bayesian optimisation', '/tuning']],
    'Distributing the trials over a cluster is practised in Databricks.',
  ],
  [/select the appropriate algorithm/i, 'run', [['Seventeen machine learning algorithms', '/ml']]],
  [
    /deep learning versus traditional/i,
    'explained',
    [
      ['Tabular foundation models', '/tabular'],
      ['Machine learning algorithms', '/ml'],
    ],
  ],

  // MLOps
  [
    /serving approaches|batch inference|real-?time inference|streaming inference|deploy code|promoting code|Split data between endpoints|model endpoint|Query custom models|custom model objects|Score a Spark ML model|inference based on type/i,
    'explained',
    [['MLOps: deploying a model', `${MLO}#deploy`]],
    'Model Serving endpoints are practised in Databricks.',
  ],
  [
    /registry|champion|alias|tag for a model|register (a|the) /i,
    'explained',
    [['MLOps: a registry with champion and challenger aliases', `${MLO}#register`]],
    'Unity Catalog’s model registry is practised in Databricks.',
  ],
  [
    /MLflow|best run|log metrics|Autologging/i,
    'explained',
    [['MLOps: tracked runs and choosing one to promote', `${MLO}#tracking`]],
    'The MLflow client and UI themselves are practised in Databricks.',
  ],
  [
    /feature (store|table|lookups|serving|computation)|online tables|point-in-time|on-demand features/i,
    'explained',
    [['MLOps: a feature store’s point-in-time join', `${MLO}#features`]],
    'Feature tables in Unity Catalog are practised in Databricks.',
  ],
  [/retraining/i, 'explained', [['MLOps: when and how to retrain', `${MLO}#retrain`]]],
  [
    /drift|Lakehouse Monitoring|Data profiling|custom metric|performance trends|endpoint health|feature slicing|granularit/i,
    'explained',
    [
      ['MLOps: monitoring and drift', `${MLO}#monitor`],
      ['Monitoring and traces', '/observability'],
    ],
    'Lakehouse Monitoring (data profiling) is practised in Databricks.',
  ],
  [
    /blue-green|canary|rollout/i,
    'explained',
    [
      ['MLOps: shadow, canary, blue-green and A/B releases', `${MLO}#deploy`],
      ['LLMOps: canary and roll back', `${LLMO}#canary`],
    ],
  ],
  [
    /MLOps strategy|model lifecycle|environment transitions/i,
    'explained',
    [['MLOps: the eight stages of the life cycle', `${MLO}#lifecycle`]],
  ],
  [
    /unit tests?|integration tests?|testing frameworks|types of testing/i,
    'explained',
    [
      ['LLMOps: the release pipeline, from unit tests to promotion', `${LLMO}#pipeline`],
      ['Eval harness', '/eval-harness'],
    ],
  ],

  // Data engineering
  [/Spark Modules/i, 'product', [['Data integration: Spark and Delta Lake code', `${DI}#lakehouse`]]],
  [
    /time travel|historical data versions|audit and view history/i,
    'explained',
    [['Data integration: open table formats and time travel', `${DI}#lakehouse`]],
  ],
  [
    /right-to-erasure|retention|purging/i,
    'product',
    [['Data integration: open table formats and time travel', `${DI}#lakehouse`]],
    'Deleting rows from Delta tables (DELETE, then VACUUM so old versions go too) is practised in Databricks.',
  ],
  [
    /PII|anonymi[sz]ation|pseudonymi[sz]ation/i,
    'part',
    [
      ['Guardrails: PII redaction', '/guardrails'],
      ['Data integration: tickets with phone numbers and emails, cleaned', `${DI}#lakehouse`],
    ],
    'Masking in Unity Catalog and deletes on Delta tables are practised in Databricks.',
  ],
  [
    /row-level (security|filtering)|column masking|column-level|row filters|ABAC|least-privilege|access controls?|GRANT/i,
    'part',
    [
      ['Data agent: row-level security on every query', '/data-agent'],
      ['Vector database: access groups on every search', '/vector-db'],
    ],
    'Unity Catalog grants, row filters and column masks are practised in Databricks.',
  ],
  [
    /Liquid Clustering|ZORDER|partitioning|table layouts|Predictive Optimization|deletion vectors/i,
    'product',
    [['Data integration: open table formats', `${DI}#lakehouse`]],
  ],
  [
    /\bstream|CDC|Change Data Feed|watermark|Auto Loader|COPY INTO|incremental/i,
    'product',
    [['Data integration: event streaming into a vector index', `${DI}#streaming`]],
    'The linked section shows events flowing into an index; Structured Streaming itself (output modes, watermarks, checkpoints), Auto Loader and Lakeflow are practised in Databricks.',
  ],
  [
    /dimensional models|star, snowflake|data modeling techniques|Metric Views/i,
    'part',
    [['Data agent: a semantic model compiled to SQL', '/data-agent']],
    'Star schemas and Unity Catalog metric views are practised in Databricks.',
  ],
  [
    /Lakeflow Jobs|job schedules|triggers|job runs|control flows|control-flow/i,
    'product',
    [['LLMOps: a pipeline of stages that stops on failure', `${LLMO}#pipeline`]],
  ],
  [
    /Build dashboards/i,
    'part',
    [
      ['Genie: a dashboard of counters and charts, with widgets drafted from a sentence', GENIE],
      ['Data agent: charts and dashboard tiles from the rows', '/data-agent'],
    ],
    'Multi-page layouts, several datasets, text and images are practised in Databricks.',
  ],
  [
    /dashboard|visuali[sz]ation/i,
    'product',
    [
      ['Genie: a dashboard of counters and charts', GENIE],
      ['Data agent: charts and dashboard tiles from the rows', '/data-agent'],
    ],
  ],
  [/alert/i, 'product', [['Tracing, KQL and alerts: an alert rule', '/tracing']]],
  [
    /system tables|cost analysis|cost models/i,
    'product',
    [['Monitoring and traces: spend by area and by model', '/observability']],
  ],
  [/managed and external tables/i, 'product', [['Data integration: choosing a store', `${DI}#stores`]]],
];

/** Where an objective with no matching rule points, by its section's name: the closest pages for the idea. */
const SECTION_LINKS: [RegExp, Link[]][] = [
  [/govern|secur|privacy|compliance/i, [['Data agent: row-level security', '/data-agent'], MULTICLOUD]],
  [/spark|dataframe|pandas|streaming|connect/i, [['Data integration: Spark and Delta Lake code', `${DI}#lakehouse`]]],
  [/sql|quer|dashboard|model(l)?ing with/i, [['Data agent: SQL over a semantic model', '/data-agent']]],
  [/ingest|import|loading|acquisition|transformation|manipulation|processing/i, [['Data integration', DI]]],
  [
    /jobs|ci\/cd|deploy|debugging|monitoring|optimi[sz]ation|troubleshoot/i,
    [
      ['LLMOps', LLMO],
      ['MLOps', MLO],
    ],
  ],
  [/machine learning|model|mlops/i, [['MLOps: from notebook to production', MLO]]],
  [
    /agent|context|knowledge|tool|memory|design|application/i,
    [
      ['Agents and tools', '/agents'],
      ['Agent workflows', '/workflows'],
    ],
  ],
];

/** What the lab does about one objective: the first rule its wording matches, or practise it in Databricks. */
export function place(text: string, section: string): Pick<Task, 'status' | 'labs' | 'note'> {
  const rule = RULES.find(([re]) => re.test(text));
  if (rule) return { status: rule[1], labs: rule[2], note: rule[3] };
  return { status: 'product', labs: SECTION_LINKS.find(([re]) => re.test(section))?.[1] ?? PLATFORM };
}
