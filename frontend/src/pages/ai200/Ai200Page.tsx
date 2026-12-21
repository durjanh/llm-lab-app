import { ExamMap, task as t, type Exam, type Task } from '../claude-architect/examMap';

/* The exam map for Microsoft's AI-200: Developing AI Cloud Solutions on Azure. Every skill in the study guide (page
   updated 30 November 2026), with where the lab practises it. The exam is about the Azure services around an AI app
   (containers, databases, messaging, Functions, Key Vault, monitoring). The lab runs some of them locally (PostgreSQL
   with pgvector, Redis, a container registry and Container Apps for the sandbox); the rest are marked as practised in
   an Azure subscription, with the lab pages that show the same idea underneath. */

const OPS = '/llmops',
  DATA = '/data-integration',
  VEC = '/vector-db',
  STACK = '/ai-stack';

const G1 = 'Implement container application hosting',
  G2 = 'Implement container-orchestrated solutions',
  G3 = 'Develop AI solutions by using Azure Cosmos DB for NoSQL',
  G4 = 'Develop AI solutions by using Azure Database for PostgreSQL',
  G5 = 'Integrate Azure Managed Redis in AI solutions',
  G6 = 'Develop event- and message-based AI solutions',
  G7 = 'Develop and implement Azure Functions',
  G8 = 'Implement secure Azure solutions',
  G9 = 'Monitor and troubleshoot Azure solutions';

const CONTAINERS: Task[] = [
  t(
    G1,
    'Build, store, version, and manage container images by using Azure Container Registry',
    'part',
    [
      ['LLMOps: containers, tagged by commit', `${OPS}#containers`],
      ['Coding agent: the sandbox image', '/coding-agent'],
    ],
    'examples/coding-sandbox/setup-app.sh creates a registry and builds the sandbox image into it. Not here: retention, locks and purging old tags.',
  ),
  t(
    G1,
    'Build and run images by using Azure Container Registry Tasks',
    'part',
    [['Coding agent: the sandbox image', '/coding-agent']],
    'setup-app.sh builds in Azure with az acr build (a quick task). Not here: triggered tasks, multi-step YAML and az acr run.',
  ),
  t(
    G1,
    'Deploy containers to Azure App Service, including configuring App Service to supply environment variables and secrets',
    'product',
    [['LLMOps: where to run a container', `${OPS}#where`]],
    'The lab reads settings from the environment and holds no keys, as the page explains; App Service app settings and Key Vault references are practised in Azure.',
  ),
  t(
    G2,
    'Deploy applications to Azure Container Apps, including environment configuration and revision management',
    'part',
    [
      ['Coding agent: the cloud sandbox on Container Apps', '/coding-agent'],
      ['LLMOps: where to run a container', `${OPS}#where`],
    ],
    'setup-app.sh creates an environment and an app, and each update makes a new revision. Not here: multiple-revision mode and splitting traffic between revisions.',
  ),
  t(
    G2,
    'Implement event-driven scaling by using Kubernetes Event-driven Autoscaling (KEDA) in Container Apps',
    'explained',
    [
      ['LLMOps: Kubernetes and scaling', `${OPS}#kubernetes`],
      ['LLMOps: where to run a container', `${OPS}#where`],
    ],
    'Scaling on requests in progress is shown with a Kubernetes autoscaler; scale rules on a queue are practised in Azure.',
  ),
  t(
    G2,
    'Deploy and manage applications to Azure Kubernetes Service (AKS) by using manifest files',
    'explained',
    [['LLMOps: a Deployment, Service and autoscaler', `${OPS}#kubernetes`]],
    'The manifests are shown and explained; nothing is deployed to AKS.',
  ),
  t(
    G2,
    'Monitor and troubleshoot solutions on AKS and Container Apps by inspecting logs, events, and end-to-end connectivity',
    'product',
    [
      ['Monitoring and traces', '/observability'],
      ['LLMOps: rolling back', `${OPS}#rollback`],
    ],
  ),
];

const DATA_SERVICES: Task[] = [
  t(G3, 'Connect to Azure Cosmos DB for NoSQL by using the SDK and run queries', 'product', [
    ['Azure services: the Cosmos DB client, point reads and queries', '/azure-services#cosmos'],
    ['Data integration: choosing a store', `${DATA}#stores`],
  ]),
  t(
    G3,
    'Optimize query performance and Request Units (RUs) consumption by using indexing policies and consistency levels',
    'explained',
    [
      ['Azure services: partition keys, projection, indexing and consistency in RU', '/azure-services#cosmos'],
      ['Vector database: Cosmos DB vector indexes and their request units', `${VEC}#diskann`],
      ['Data integration: choosing a store', `${DATA}#stores`],
    ],
    'A model of the charges runs in the browser; the real charge is read from each response in Azure.',
  ),
  t(
    G3,
    'Store and retrieve embeddings and execute vector similarity search for semantic retrieval',
    'explained',
    [
      ['Vector database: Cosmos DB’s vector policy, indexes and VectorDistance', `${VEC}#diskann`],
      ['Vector database: the same search, run on pgvector', VEC],
      ['Embeddings and RAG', '/embeddings'],
    ],
    'Explained with Cosmos DB’s own policy and query; the search itself runs here on pgvector.',
  ),
  t(
    G3,
    'Implement a change feed processor to detect and handle new or updated items',
    'product',
    [['Data integration: event streaming into a vector index', `${DATA}#streaming`]],
    'The page shows changes flowing into an index; the change feed processor itself is practised in Azure.',
  ),
  t(
    G4,
    'Connect and query Azure Database for PostgreSQL by using SDKs',
    'part',
    [
      ['Vector database', VEC],
      ['Semantic cache', '/semantic-cache'],
    ],
    'Runs on PostgreSQL in Docker (./tools/vector-db.sh) with psycopg. Not here: an Azure flexible server and signing in with an Entra token.',
  ),
  t(
    G4,
    'Model schemas and implement indexing strategies, including designing tables and choosing appropriate data types',
    'run',
    [
      ['Vector database: how it works', VEC],
      ['Data agent: a warehouse schema', '/data-agent'],
    ],
  ),
  t(
    G4,
    'Implement indexing strategies, including optimizing query latency and reducing pgvector compute overhead',
    'run',
    [
      ['Vector database: the HNSW index in the query plan', VEC],
      ['Vector database: HNSW, IVFFlat or DiskANN', `${VEC}#diskann`],
    ],
    'HNSW runs here; IVFFlat and DiskANN (pg_diskann, Azure only) are explained.',
  ),
  t(G4, 'Configure compute, memory, and storage resources to support vector workloads', 'product', [
    ['Vector database: index sizes, memory and maintenance_work_mem', `${VEC}#diskann`],
  ]),
  t(
    G4,
    'Run vector similarity search, including storing embeddings, semantic retrieval, and implementing retrieval-augmented generation (RAG) patterns by using metadata filter',
    'run',
    [
      ['Vector database: search with a tag filter, then answer', VEC],
      ['Semantic cache', '/semantic-cache'],
      ['GraphRAG', '/graphrag'],
    ],
  ),
  t(
    G4,
    'Implement connection optimization to improve throughput and minimize latency',
    'gap',
    [],
    'The lab opens one connection per request. Not here: a connection pool (psycopg_pool) or the PgBouncer built into a flexible server.',
  ),
  t(
    G5,
    'Implement Azure Managed Redis data operations, including caching, expiration, and invalidation',
    'part',
    [
      ['Azure services: cache-aside, expiry and invalidating with a version', '/azure-services#redis'],
      ['AI stack: Redis as memory, with a TTL', STACK],
      ['Semantic cache: what to cache and when to drop it', '/semantic-cache'],
    ],
    'examples/stack/memory/redis runs on Redis 8 in Docker, not Azure Managed Redis.',
  ),
  t(
    G5,
    'Implement vector indexing to enable similarity search',
    'part',
    [['AI stack: Redis as a vector database', STACK]],
    'examples/stack/vector-dbs/redis builds a vector index on Redis 8 in Docker, not Azure Managed Redis.',
  ),
];

const CONNECT: Task[] = [
  t(
    G6,
    'Queue and process back-end operations by using Azure Service Bus, including dead-letter queue handling, messages, topics, and subscriptions',
    'explained',
    [
      ['Azure services: peek-lock, a lost lock, idempotence and dead letters', '/azure-services#service-bus'],
      ['Data integration: queues, streams, webhooks and batch', `${DATA}#messaging`],
    ],
    'Queues, locks and the dead-letter path run as a model in the browser; Service Bus itself is practised in Azure.',
  ),
  t(
    G6,
    'Implement event-driven workflows by using Azure Event Grid, including filters, custom events, and retries',
    'explained',
    [['MedAssist architecture: the phone line', '/medassist/architecture']],
    'MedAssist’s phone webhook answers Event Grid’s incoming-call events and its subscription handshake, but its phone number is retired, so it does not run now. Not here: custom topics, filters and retry policies.',
  ),
  t(G7, 'Build serverless APIs, including implementing triggers and bindings', 'product', [
    ['Azure, GCP and AWS: where Functions fits', '/multicloud'],
  ]),
  t(G7, 'Configure and deploy function apps', 'product', []),
];

const SECURE: Task[] = [
  t(
    G8,
    'Secure secrets by using Azure Key Vault, including rotation and retrieval',
    'product',
    [
      ['Azure services: who can read a secret, and rotating it without failures', '/azure-services#key-vault'],
      ['Foundry operations: managed identity and security settings', '/foundry-operations'],
    ],
    'The lab is keyless, so it keeps no secret in a vault; the access models and rotation run as a model in the browser.',
  ),
  t(G8, 'Store and retrieve app configuration information by using Azure App Configuration', 'explained', [
    [
      'Azure services: labels, Key Vault references, the sentinel and feature flags',
      '/azure-services#app-configuration',
    ],
  ]),
  t(
    G9,
    'Trace distributed systems by using OpenTelemetry SDKs',
    'part',
    [
      ['Tracing, KQL and alerts: this backend’s spans, traceparent and an orphan', '/tracing'],
      ['Monitoring and traces: every model call', '/observability'],
      ['Agent frameworks: 10 tracing', '/agent-frameworks'],
    ],
    'The backend traces every request and model call with the OpenTelemetry SDK. Sending them to Application Insights needs its connection string and the Azure Monitor exporter.',
  ),
  t(
    G9,
    'Write KQL queries to analyze logs and metrics',
    'part',
    [
      ['Tracing, KQL and alerts: KQL and an alert rule on your own telemetry', '/tracing'],
      ['Foundry operations: metrics from Azure Monitor', '/foundry-operations'],
    ],
    'A part of KQL runs in the browser over the same tables; the full language runs in Log Analytics.',
  ),
];

const AI200: Exam = {
  id: 'ai200',
  name: 'AI-200: Developing AI Cloud Solutions on Azure',
  code: 'AI-200',
  pageUrl: 'https://learn.microsoft.com/en-us/credentials/certifications/resources/study-guides/ai-200',
  item: ['skill', 'skills'],
  domainWord: ['functional group', 'functional groups'],
  product: {
    label: 'in Azure',
    means: 'practise it in an Azure subscription; linked pages show the idea underneath',
    count: 'are practised in an Azure subscription',
  },
  intro: (
    <>
      Every skill in Microsoft’s study guide for AI-200, the exam for the Microsoft Certified: Azure AI Cloud Developer
      Associate, with where to practise it in this lab. The exam is about the Azure services around an AI app rather
      than the models; where the lab runs a service locally instead of in Azure, the map says so.
    </>
  ),
  facts: [
    <>
      Pass: <b>700</b> or more
    </>,
    <>
      Guide updated <b>30 November 2026</b>
    </>,
    <>
      Language: <b>Python</b>
    </>,
    <>Associate level</>,
  ],
  source: (
    <p className="small muted">
      Source: the{' '}
      <a href="https://learn.microsoft.com/en-us/credentials/certifications/resources/study-guides/ai-200">
        AI-200 study guide
      </a>{' '}
      on Microsoft Learn, read on 14 December 2026. The guide gives no “skills measured as of” date. It names Python as
      the language and does not mention C# or .NET. Its training link points to AZ-204’s learning paths, and it lists a
      practice assessment on AI Skills Navigator and an exam prep video.
    </p>
  ),
  audience: (
    <>
      <p>
        <b>For</b> a developer who works on every phase of an AI solution on Azure, mostly the back-end services:
        requirements, design, development, deployment, security and monitoring. Microsoft expects proficiency in:
      </p>
      <ul className="small">
        <li>Azure and third-party SDKs, and Python.</li>
        <li>Azure data management services and vector databases.</li>
        <li>Azure messaging and eventing.</li>
        <li>Containerised applications on Azure.</li>
        <li>Azure monitoring and troubleshooting.</li>
      </ul>
    </>
  ),
  // Each weight is the midpoint of the guide's range, for the bars only; the page shows weightLabel, never a total.
  domains: [
    { n: 1, name: 'Develop containerized solutions on Azure', weight: 22.5, weightLabel: '20–25%', tasks: CONTAINERS },
    {
      n: 2,
      name: 'Develop AI solutions by using Azure data management services',
      weight: 27.5,
      weightLabel: '25–30%',
      tasks: DATA_SERVICES,
    },
    { n: 3, name: 'Connect to and consume Azure services', weight: 22.5, weightLabel: '20–25%', tasks: CONNECT },
    {
      n: 4,
      name: 'Secure, monitor, and troubleshoot Azure solutions',
      weight: 22.5,
      weightLabel: '20–25%',
      tasks: SECURE,
    },
  ],
  prepare: (
    <ul>
      <li>
        <b>Vector data</b> (the largest group): <a href={VEC}>Vector database</a> (tables, the HNSW index, filtered
        search and answers) and <a href="/semantic-cache">Semantic cache</a> run here on PostgreSQL; then try the same
        in Cosmos DB for NoSQL and Azure Managed Redis in a subscription.
      </li>
      <li>
        <b>Containers:</b> <a href={`${OPS}#containers`}>LLMOps</a> (images, manifests and scaling), then deploy one
        image to App Service, Container Apps and AKS.
      </li>
      <li>
        <b>Messaging and Functions:</b> <a href={`${DATA}#messaging`}>queues and dead letters</a> on Data integration,
        then build a Service Bus queue, an Event Grid subscription and a function app with triggers and bindings.
      </li>
      <li>
        <b>Secure and monitor:</b> <a href="/tracing">Tracing, KQL and alerts</a> and{' '}
        <a href="/observability">Monitoring and traces</a>, then Key Vault, App Configuration, and the same queries in
        Log Analytics.
      </li>
    </ul>
  ),
};

export default function Ai200Page() {
  return (
    <main className="page-ai200">
      <ExamMap exam={AI200} />
    </main>
  );
}
