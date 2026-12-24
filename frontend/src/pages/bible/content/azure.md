## Document Automation (`/documents`)

**In one line:** document assembly stays deterministic (a Word template filled from questionnaire answers), and the model only works around it: authoring templates, proposing answers with quotes, and reviewing the result.

**Key terms**

- **Document assembly**: generating a document by filling a template's variables, conditional clauses and repeated sections from structured answers, with no model in the loop.
- **docxtpl / Jinja tags**: the Python library the lab uses; `{{ field }}` is a variable, `{%p if x %}` an optional paragraph, `{%p for item in list %}` a repeated paragraph.
- **Questionnaire**: the form of questions, generated from the template's fields, whose answers drive assembly.
- **Structured outputs**: the model's reply is constrained to a JSON schema (here `output_config.format = json_schema`), so the code gets fields, not prose to parse.
- **Extraction with provenance**: every proposed answer carries the quote it came from and a confidence, so a person can verify it at a glance.
- **Human in the loop**: AI proposes, a person confirms; nothing enters the document without being shown.
- **Model per step**: rare, hard steps (authoring a template) get a stronger model; frequent steps (filling, checking) get a fast, cheap one.

**Questions they could ask**

- **Q:** Why not just ask the LLM to write the whole contract?
  **A:** Because legal output must be reproducible and auditable. A template filled by code gives the same document for the same answers every time, and lawyers can review the template once. The model is used where it adds value, reading messy source notes and spotting inconsistencies, and its output is structured data a person confirms rather than free text that goes straight into the document.
- **Q:** How do you stop the model inventing an answer for a field?
  **A:** Require a verbatim quote for each proposed value and a confidence, and show both beside the field. Fields the source does not mention stay empty rather than guessed. In production I would also check the quote actually appears in the source in code, and track extraction accuracy per field against a labelled set.
- **Q:** How would you evaluate this before rolling it out to a legal team?
  **A:** Build a gold set of source documents with hand-filled answers, then measure per-field precision and recall for extraction, precision of the review step (are its issues real), and time saved per document. Run it for both the cheap and the strong model, because the schema and prompts are identical, so the comparison is like for like.
- **Q:** What are the failure modes in turning a finished document into a template?
  **A:** The model can propose replacements that are not in the text, or overlapping clauses. The code only wraps text it actually finds, replaces longer strings first (so a full company name is replaced before its short form), refuses overlapping clause spans, and reports anything it could not find rather than silently skipping it.

**What I built:** A FastAPI service using docxtpl for deterministic assembly and a live preview, with Claude (or an Azure OpenAI GPT deployment, same schema) for template authoring, questionnaire answers extracted with quotes, a talk-to-fill chat with Azure Speech dictation, and a final review. Each AI step is a schema-constrained call charged to a spend tracker, and the page shows its cost.

## Case Handling on Azure (`/casework`)

**In one line:** a multi-agent pipeline drafts complaint decisions from records and policy, separate checks verify it, a named person approves, and everything goes into a tamper-evident audit log with a release gate.

**Key terms**

- **Multi-agent pipeline**: separate prompts for intake, evidence gathering, query planning, drafting, verification and revision, each with a narrow job and its own structured output.
- **Function calling (tool loop)**: the evidence agent calls read-only tools over three systems of record in a bounded loop (six rounds) until it returns facts.
- **Hybrid search**: one Azure AI Search request running BM25 keyword search and a vector query together, merged by Reciprocal Rank Fusion.
- **Semantic ranker**: Azure AI Search's reranker that rescores the top hybrid results with a language model, enabled with `queryType: semantic` and a semantic configuration.
- **Groundedness check**: a separate model call that tests each claim in the draft against the facts and policy extracts it cites.
- **Rule check**: code recalculates the decision and compensation from the records and policy; the model proposes, code verifies.
- **Hash-chained audit log**: append-only JSON lines where each entry stores the hash of the previous one, so editing or deleting an entry breaks the chain.
- **Release gate**: thresholds (decision 80%, compensation 80%, groundedness 90%) on a gold set that a prompt, model or retrieval change must pass before it ships.

**Questions they could ask**

- **Q:** How do you make an LLM-drafted decision safe to send to a member of the public?
  **A:** Layer the controls. Every claim must cite a fact id or a policy id; a separate verifier checks those citations; code recomputes the money from the rules; failures go back for one revision. Then a named caseworker reads, edits and approves, and approving despite failed checks requires a written reason.
- **Q:** Why recompute the compensation in code rather than trust the model?
  **A:** Arithmetic over dates and rates is deterministic and has a right answer, so code is cheaper and more reliable. The model is good at reading the policy and writing the letter. Comparing the two also gives a measurable signal: a mismatch flags the draft and feeds the revision prompt.
- **Q:** Is a hash chain enough for a tamper-proof audit trail?
  **A:** It is tamper-evident, not tamper-proof. Anyone with write access could rewrite the whole file and recompute every hash. In production I would anchor the latest hash somewhere the application cannot change, such as Azure Blob immutable storage or a ledger table in Azure SQL, and write the log under a separate identity.
- **Q:** How do you stop a prompt change from silently degrading quality?
  **A:** Version each prompt by a hash of its text and record the version with every model call. Run the whole pipeline over a gold set with hand-worked outcomes and block the release if any gated metric falls below its threshold. First-draft accuracy is reported too, so you can see how much the revision loop is covering for.
- **Q:** Why hybrid plus semantic ranker for policy retrieval?
  **A:** Policies use exact terms like "Stage 1" that keyword search matches well, while residents describe things in their own words, which vectors handle. RRF combines both, and the semantic ranker improves the order of the top results. The model plans four to six narrow queries, one per rule, so each search targets one rule.

**What I built:** Azure OpenAI (chat and text-embedding-3-small) and Azure AI Search over REST, both keyless with `DefaultAzureCredential` (Search needs the Search Index Data Contributor role). The run streams NDJSON to the page step by step; approval is a separate endpoint that refuses a second decision (409) and logs the reviewer, whether the letter was edited, and a hash of the letter sent.

## MedAssist on Foundry (`/medassist`)

**In one line:** a Foundry prompt agent books GP appointments; the model decides which tools to call, while what it is allowed to do is enforced in code inside the tools.

**Key terms**

- **Foundry prompt agent**: an agent definition (model, instructions, tools) stored and versioned in a Microsoft Foundry project, created with `PromptAgentDefinition`.
- **File Search tool**: a hosted tool that searches a vector store of uploaded documents (here the practice's information leaflets) and runs on Foundry's side.
- **Code Interpreter tool**: a hosted sandbox where the agent runs Python, used here for every calculation such as BMI.
- **Function tool**: a tool the agent requests but your code runs; the result goes back as a `function_call_output` item.
- **Conversation**: Foundry's server-side conversation state, referenced by id on each `responses.create` call.
- **Rules in tools**: constraints such as "book only a slot the patient has already seen" and "cancel takes two turns" live in the tool code, not the prompt.
- **Least privilege by session**: the signed-in patient is fixed by the portal session, so no tool argument can reach another patient's record.

**Questions they could ask**

- **Q:** Why put the booking rules in the tools rather than in the system prompt?
  **A:** A prompt is a request; the model does not always follow it, and it can be argued with. Code cannot. Here `book_appointment` refuses a slot offered in the same turn (the patient has not seen it yet), the database update only claims a slot that is still free, and cancelling returns "confirm first" until a later turn. The prompt explains the behaviour; the code guarantees it.
- **Q:** How does the tool loop work with a Foundry agent?
  **A:** Each patient message goes to `responses.create` with the conversation id and an agent reference. Foundry runs File Search and Code Interpreter itself; any function calls come back to our backend, which runs them against the session and sends the outputs back, round after round, up to six rounds, until the agent replies in words.
- **Q:** What would you change to run this in production for real patients?
  **A:** Real identity (Entra External ID or the NHS login equivalent) feeding the session, a managed identity for the backend instead of `az login`, private networking to Foundry, content safety on inputs and outputs, and evaluation sets for emergencies and refusals. I would also budget for File Search and Code Interpreter sessions, which are billed separately from tokens and are not counted by the lab's spend tracker.
- **Q:** How do you handle safety-critical messages like chest pain?
  **A:** The instructions say to give the 999 advice in the first sentence before doing anything else, and never to advise on doses. The page has test prompts for these (chest pain, a partner asking for someone's medication, a dose question). For production I would back that with a deterministic screen in code, as the Aftercare page does, because instructions alone are not a guarantee.

**What I built:** The agent is created once by `examples/medassist/medassist.py` (vector store, File Search, Code Interpreter, four function tools). The backend gateway uses `azure-ai-projects` with `DefaultAzureCredential` (Foundry User role), and the same `clinic.py` tool loop and rules serve the page, the command line and a C# port. A "Behind the portal" panel shows the real database, texts and audit log changing.

## Review Analysis with Azure Language (`/reviews`)

**In one line:** prebuilt Azure Language features (language detection, sentiment with opinion mining, key phrases, entities) applied to multilingual reviews, compared with asking a language model the same.

**Key terms**

- **Language detection**: returns the primary language as a name and ISO 639-1 code with a confidence from 0 to 1.
- **Sentiment analysis**: positive, neutral, negative and mixed labels per sentence and per document, with three scores that sum to 1.
- **Opinion mining**: aspect-based sentiment that links a target ("cable") to what was said about it ("stopped charging").
- **Key phrase extraction**: the main talking points, returned in the text's own language.
- **Named entity recognition (NER)**: names with a category such as Product, Organization or Location.
- **Text record**: the billing unit, one per feature for each started 1,000 characters.
- **modelVersion**: a request parameter that pins a feature's model so results do not shift when Microsoft updates it.

**Questions they could ask**

- **Q:** Why detect the language first?
  **A:** The other features assume English when no language is given, so a German review would be scored as if it were English. The page detects first and passes the code on. It also maps `zh_chs` to `zh-hans`, because detection and the other features use different codes for Chinese.
- **Q:** Would you use Azure Language or an LLM for this today?
  **A:** Microsoft is retiring sentiment analysis, opinion mining and key phrase extraction from Azure Language on 31 March 2029 and points new projects to Foundry models, so for new work I would start with a model and a JSON schema. A model can use my own categories and report phrases in English for counting across languages. Azure Language still gives calibrated scores and pinned model versions, which matter when you need stable trends over time.
- **Q:** What traps are there in trusting the dashboard numbers?
  **A:** Stars and text often disagree, and sometimes the text is right. Entity labels are noisy: a brand can come back as a Location, or as a Product in one language and an Organization in another, so a list of your own brands matched in code is better for counting. Detection returns one language per document, so a mixed-language review is analysed as the first language.
- **Q:** How do you handle the service limits at scale?
  **A:** Each feature has its own documents-per-request limit (here 10 for sentiment and key phrases, 5 for entities, 1,000 for detection), so the gateway splits the list and sends the batches in parallel. A 429 comes back as a clear "wait and retry" message. The service also caches results per session, so the same text is never paid for twice.

**What I built:** A keyless REST gateway to `/language/:analyze-text` (api-version 2024-11-01) with an Entra token (Cognitive Services Language Reader), batching by feature limit with a thread pool. A comparison panel sends the same review to Claude with a schema and shows the two side by side, with cost.

## Aftercare: Post-discharge Follow-up Agent (`/aftercare`)

**In one line:** an agent calls or texts discharged patients to check medicines, warning signs and follow-up; the conversation is the model's, but identity, escalation, the checklist and the record are rules in code that hold under two different engines.

**Key terms**

- **LACE index**: a 30-day readmission or death risk score from Length of stay, Acute admission, Comorbidity (Charlson) and Emergency visits; 10 or more is high risk.
- **Identity gate**: nothing clinical reaches the model until the patient's date of birth matches; three wrong answers lock the call.
- **Deterministic emergency screen**: every patient message is checked for emergency phrases in English and Spanish before the model sees it, with negation handling.
- **Code-held checklist**: the call cannot finish until medicines, warning signs, follow-up and barriers are recorded, unless the patient ends it.
- **Microsoft Agent Framework**: Microsoft's agent SDK; here an `Agent` on `FoundryChatClient` (the Responses API on the Foundry project) runs the tool loop itself.
- **Prompt caching**: the instructions and tool definitions are marked `cache_control: ephemeral` so each Claude round pays full price only for new tokens.
- **Outcome-based evaluation**: scripted simulated patients, with code checking what the call left in the record rather than asking a model whether it went well.

**Questions they could ask**

- **Q:** What changes when you move from your own tool loop to a framework that runs the loop for you?
  **A:** You no longer see each round, so every rule has to live inside the tools, which is why they are there. Agent Framework also runs parallel tool calls at the same moment; two writes on one SQLite connection failed until a lock made tools run one at a time per call. Our own Claude loop runs them in order, so the bug only showed under the framework.
- **Q:** How do you test a conversational agent like this?
  **A:** Eight scripted patients, each with a story and checks: a prescription never collected, chest pain mid-call, a Spanish speaker, a neighbour answering. A simulated patient plays the story and code inspects the record afterwards: tasks raised, escalation level, note in English. I test what the call left behind, not what the agent said, and read transcripts as well as the score.
- **Q:** How do you stop the agent leaking data to the wrong person?
  **A:** The model only gets the first name, the wave and the channel until the date of birth matches in code. It cannot leak what it was never given. Three failed attempts lock the call, and every recorded answer must quote the patient's latest message, which is checked.
- **Q:** What did you learn comparing models?
  **A:** Both Haiku and gpt-5.4-mini passed every check once the rules were in code. Before that, gpt-5.4-mini invented answers and wrote a Spanish care-team note, and Haiku recorded a medicine before asking. In that run gpt-5.4-mini cost about four times as much. Different models fail differently, so the guardrails must not depend on one model's habits.
- **Q:** How would this connect to a real hospital system?
  **A:** The lab uses SQLite, but each write already has the shape of a FHIR resource (tasks, appointments, communications, the note), so it would go to the EHR's FHIR API, or an integration layer where there is no API. A real phone line would add telephony such as Azure Communication Services; the speech-to-text, agent, text-to-speech pipeline and the rules would stay the same.

**What I built:** One tool file (`examples/aftercare/ward.py`) serves both engines: Claude through our Messages API loop with cached tools, and Agent Framework on a Foundry model with keyless sign-in. Voice uses Azure Speech neural voices in the browser; the care team's queue shows tasks the agent raised, which only a person can close.

## Data Agent with a Semantic Layer (`/data-agent`)

**In one line:** an analytics agent answers questions over a warehouse by querying a semantic model first, adding a field when one is missing, and writing SQL only as a fallback, with row-level security enforced below the model.

**Key terms**

- **Semantic layer**: declared topics, joins, dimensions, measures and timeframes, so "merge rate" means the same thing in every chart.
- **Query compiler**: code that checks field names, puts values in parameters and builds the SQL from a structured query.
- **Row-level security (RLS)**: limiting rows by the caller's identity; here each company's queries run on a copy holding only its rows.
- **SQLite authorizer**: a per-statement callback that allows only reads (no writes, PRAGMA or ATTACH), on a read-only connection.
- **Progress handler timeout**: stops any query running longer than five seconds; results are capped at 5,000 rows.
- **Value lookup**: the agent fetches real values ("harbour") before filtering, instead of guessing them.
- **Tenant-scoped cache**: the result cache key includes the company, because the same SQL returns different rows per tenant.

**Questions they could ask**

- **Q:** Why not just let the model write SQL against the schema?
  **A:** Free SQL invents columns, picks wrong joins and redefines metrics from chart to chart. A semantic model gives agreed definitions and lets code validate every name. SQL stays available for what the model cannot express, such as ranks or cross-topic subqueries, but it is the fallback, not the default.
- **Q:** How do you make multi-tenant data safe with an LLM writing queries?
  **A:** Never rely on the prompt to filter. The company comes from the sign-in, no tool takes a company argument, and every query runs on a database holding only that tenant's rows. My first attempt used views named like the tables, and it leaked: a CTE named after the view read the base table. On a real warehouse I would use native row policies, such as Azure SQL security policies or Postgres `CREATE POLICY` with a role that cannot bypass them.
- **Q:** What happens when the agent's SQL is wrong?
  **A:** The error goes back to the model as a tool result, so it fixes its own query. A new field is tried once before it joins the model, so a bad expression fails as a tool error rather than as a broken chart later. The model sees only the first 40 rows and a summary, so long results do not fill the context.
- **Q:** What would you do differently on Azure?
  **A:** Run it on Azure SQL or Fabric with Entra sign-in per user, a read-only database role, row-level security policies tied to the user's claims, and query timeouts set on the server. The semantic model itself could live in a Power BI or Fabric semantic model if the organisation already has one.

**What I built:** Claude drives nine tools (search the model, describe a topic, look up values, run a query, create a field, describe the schema, run SQL, set a chart, add to a dashboard) in a streamed background run. People can edit the agent's query in a field list or SQL tab, which runs through the same checks at no model cost.

## Genie: Talk to Your Data (`/genie`)

**In one line:** an assistant that writes PostgreSQL at run time over a curated space of read-only views, answers with the SQL, a table and a chart, and gets more accurate as the space's authors add instructions, trusted queries and benchmarks.

**Key terms**

- **Space**: the curated unit of Databricks AI/BI Genie: the tables it may use, instructions, sample questions, trusted queries and benchmarks.
- **Trusted query**: SQL the authors checked; when it answers the question as asked, Genie runs it instead of its own, and says so.
- **Benchmark**: a question with known right SQL; a run compares Genie's result with the benchmark's by rows and values, not wording.
- **Read-only reader**: a login role that can only SELECT from the views, with read-only sessions and a statement timeout. Logging in as it matters: a session that starts as a superuser and switches role with SET ROLE can switch back.
- **Row-level security**: policies on a table that PostgreSQL adds to every query, so each login gets only the rows it may see, whatever the SQL says.
- **Connection pool**: connections kept open and lent out in turn, because opening one costs a login and a new process. What one borrower set must be cleared before the next.
- **Briefing**: the editable part of the system prompt: notes on how the tables fit together, drafted by the model from the schema and corrected by a person.
- **Saved answer**: an answer kept in PostgreSQL for an hour and served again for the same question while nothing it rests on has changed, with when its data was retrieved.
- **Lease**: a row that says who is working an answer out and until when, so others asking the same thing wait for it instead of paying again.
- **Join relationships**: the joins between views, given to the model, because a table listed without a join condition multiplies every figure.

**Questions they could ask**

- **Q:** How do you stop a model from changing data when it writes SQL?
  **A:** In layers, none of them the prompt. Only one SELECT is accepted; the SQL runs on a connection that logged in as a role with no rights but SELECT on curated views; the transaction is read-only; and a statement timeout stops runaway queries. A write fails at the database even if the checks miss it.
- **Q:** How do you make sure each person sees only their own rows, when a model writes the SQL?
  **A:** Leave it to the database, by who is logged in. Each person's queries run under their own login, and row-level security compares `session_user` with a table of rights. A setting such as `app.user_id` is the usual pattern with a trusted application, but it is not safe here: a SELECT can call `set_config` and change it. Three details matter. A view reads its tables as its owner, so the owner must not be a superuser, or the policies are skipped. Policies are joined with OR unless one is RESTRICTIVE, so an older, looser policy can let rows through. And a saved answer must be kept apart by rights, or the cache leaks what the database protected. Measure it too: the planner misjudges how many rows a policy lets through, and here it turned a 1.4-second query into 3.1 seconds until nested loops were switched off for those logins, which made it 0.6.
- **Q:** How does the model know the schema, and who writes the system prompt?
  **A:** Three parts, by who can be trusted with each. Code writes the tables, columns, notes and joins from the database's own catalogue for every question, so none is invented or out of date. The authors write what the business means. The model drafts a briefing on how the tables fit together, a person corrects it, and the last two versions are kept to compare or restore. A fingerprint of the schema says when the briefing was written for other tables. Never let the model be the source of the schema itself.
- **Q:** What makes text-to-SQL answers wrong, and how do you catch it?
  **A:** Plausible but wrong SQL: a missing join condition, a business word read differently ("sales" with unpaid orders), the wrong year. A small local model in this lab produced a cross join that reported £208 million for one brand. Instructions define the words, trusted queries cover the common questions, join relationships go to the model with the tables, and benchmarks measure accuracy before and after each change.
- **Q:** How do you test it under load?
  **A:** Know how much data is behind each time: this page shows the records and their size, counted exactly and stored, at most twice a day. Then scale the data and run the real queries many at once against the same reader. At 5 million order lines the first run showed a query timing out; the plan showed a cast on the join key and sorts spilling to disk. Widening the key, storing each line's total and giving the reader more working memory took it from 4.7 seconds to 0.5. Past the reader's connection limit PostgreSQL refuses a login, so the backend holds extra queries back until a place is free.
- **Q:** How do you let it make a workbook or a chart nobody planned for, without letting model-written code near the data?
  **A:** Split the two. The queries run as the read-only reader; the code runs in a sandbox container with no database address, key or password, and gets only the rows of queries it names, as CSV files. The figures therefore come from the data and are never typed by the model, and a bad script can spoil only its own workspace.
- **Q:** Several people ask the same question within the hour. How do you avoid paying for each, without serving a stale answer?
  **A:** Save the answer in the database under a key made of everything it depends on: the normalised question, the conversation before it, the model, the space's settings, the prompts and a version of the data. PostgreSQL already counts the rows inserted, updated and deleted in each table, so the version costs one small query, and a new order changes the key. The hour is a limit on top. Show when the data was retrieved and offer to ask again. Match exactly, not by meaning: "sales in March" and "sales in May" are close in an embedding and have different answers.
- **Q:** What else lets it take more users?
  **A:** Share one answer between people asking the same thing at the same moment, with a lease in the table so it works across servers. Limit how many questions run at once and queue the rest in order, with an end to the queue. Hold queries back before the database's connection limit instead of failing at it. Run the queries of one turn side by side. Cap what one question can spend. Pool the database connections, and clear each one between borrowers. What still ties this lab to one server is the chats and files on its disk; they would move to the database and blob storage next.

**What I built:** two spaces in PostgreSQL, an invented shop with its policy documents and Microsoft's Northwind (scaled to 5 million lines with a script), each with its own views, chats and benchmarks. Four people use it, each with a login limited to their rows by row-level security, their own chats and their own dashboard; one more dashboard is shared, and shares its SQL and never its rows. For Excel, PowerPoint, Word, PDF and pictures it writes Python that runs in the Docker sandbox, following the lab's skills. Every answer keeps an activity log: each model turn's tokens and cost, and each tool call's SQL or code, result and time. Answers are saved per chat, a thumbs down becomes an instruction, and the dashboard drafts a widget from a sentence for someone to accept or reject.

## AI-103 Exam Map (`/ai-103`)

**In one line:** every skill in the AI-103 "Developing AI Apps and Agents on Azure" study guide (as of 16 April 2026), mapped to a lab page where it runs or is explained.

**Key terms**

- **Exam domains and weights**: Plan and manage an Azure AI solution 25–30%; Implement generative AI and agentic solutions 30–35%; Computer vision 10–15%; Text analysis 10–15%; Information extraction 10–15%. A score of 700 passes.
- **Foundry project**: the workspace in a Microsoft Foundry resource that holds model deployments, agents, connections, evaluations and tracing; apps connect through its endpoint with `azure-ai-projects`.
- **Foundry Tools**: the prebuilt AI services (Language, Translator, Speech, Content Safety, Content Understanding) alongside models.
- **Deployment types**: Global Standard, Data Zone Standard, regional Standard, Provisioned (PTU), Global Batch and Developer, which trade price, quota and data residency.
- **Keyless authentication**: Microsoft Entra ID with a managed identity and data-plane roles, with `disableLocalAuth` switching keys off.
- **Guardrails (content filters)**: Content Safety categories with severity thresholds, Prompt Shields for direct and indirect prompt injection, protected material and groundedness detection.
- **Evaluators**: built-in quality evaluators (groundedness, relevance, coherence, fluency) and safety evaluators, run locally or as cloud evaluations in Foundry.
- **Content Credentials (C2PA)**: signed provenance metadata embedded in generated images.

**Questions they could ask**

- **Q:** A company must keep inference data inside the EU but wants high quota. Which deployment type?
  **A:** Data Zone Standard (EU), which keeps processing within the EU data zone while pooling capacity across its regions. Global Standard gives the most quota but can process anywhere. Regional Standard keeps data in one region but has lower quota and fewer models.
- **Q:** An app gets 429s even though monthly token usage is far below quota. Why, and what do you do?
  **A:** Rate limits are per minute per deployment, and requests per minute are checked over short windows of 1 or 10 seconds, so bursts throttle you. Read the `x-ratelimit-remaining-*` headers, honour `retry-after`, smooth traffic with a queue, spread load across deployments or regions, or move steady volume to provisioned throughput.
- **Q:** How do you let an app call Azure OpenAI without storing a key?
  **A:** Give the app a managed identity, assign it the Cognitive Services OpenAI User role (or the Foundry User role for agents) on the resource, use `DefaultAzureCredential`, and set `disableLocalAuth` to true. Add private endpoints and disable public network access for production.
- **Q:** Which search configuration gives the best grounding for RAG?
  **A:** Usually hybrid search (keyword plus vector, merged by RRF) with the semantic ranker on top, but measure it on labelled questions. Exact codes favour keyword; paraphrases favour vectors; the semantic ranker improves the top of the list but is not always better.
- **Q:** A document contains hidden instructions that try to hijack the agent. Which feature detects that?
  **A:** Prompt Shields in Azure AI Content Safety, with the document passed in the `documents` field, which is the indirect prompt injection (document attack) check. User-input jailbreaks are checked in `userPrompt`. For text inside images, extract it first (OCR or Content Understanding) and then screen it.

**What I built:** A static map page (`AREAS` in `Ai103Page.tsx`) listing each skill with links to the labs, tagged "runs here" or "explained" where something outside the lab is needed (indexer skillsets, video generation, the CI/CD workflow's first run). Six labs were built for the exam: guardrails, Content Understanding, image generation, search pipeline, translation and speech, and Foundry operations.

## Content Understanding and Vision (`/content-understanding`)

**In one line:** two ways to read files: Azure Content Understanding for Markdown and fields with confidence scores and source boxes, and a multimodal model for captions, alt text, visual Q&A and regions.

**Key terms**

- **Azure Content Understanding**: a Foundry Tool that analyses documents, images, audio and video into Markdown and schema fields, using OCR, layout and a generative model.
- **Analyzer**: a configuration (prebuilt such as `prebuilt-layout`, `prebuilt-invoice`, `prebuilt-documentSearch`, or custom) that defines what to extract.
- **Field methods**: `extract` (copy what is printed), `classify` (choose from a fixed list) and `generate` (work something out).
- **Confidence and grounding**: each field value comes with a score and the bounding box it came from, enabled by `estimateFieldSourceAndConfidence`.
- **Straight-through processing**: high-confidence values go through automatically; low-confidence ones go to a person.
- **Agentic mode**: a preview workflow (successor to the 2025 "pro mode") that reasons over evidence in several steps, at more cost and time.
- **Supported models**: each analyzer lists the completion models it accepts; the resource needs default model deployments set.

**Questions they could ask**

- **Q:** When would you use Content Understanding over just sending the image to GPT?
  **A:** When extraction will be automated at volume. Content Understanding gives each field a confidence and a source box, so you can route low-confidence values to review and audit where a value came from. A model's answer has neither, and its boxes are approximate. Use the model for flexible tasks like captions, alt text and questions about one picture.
- **Q:** An invoice's lines add up to 409 but its subtotal says 400. How do you catch that?
  **A:** Add a `generate` field that works out the sum, alongside `extract` fields for what is printed, then compare in code. Here the standard analyzer got 409 against 400 correctly. Agentic mode also got it, but took about five times as long, used four times the tokens and garbled the pound sign, so use it only when standard gets an answer wrong.
- **Q:** How do you treat generated fields compared with extracted ones?
  **A:** As drafts. Extracted values here had confidences of 0.9 and above; generated notes came in under 0.25. Extraction is a different promise from generation, and the review workflow should reflect that.
- **Q:** What went wrong deploying it, and what is the lesson?
  **A:** A domain prebuilt refused gpt-4.1-mini and needed a full-size model deployment. Check each analyzer's supported models before deploying, deploy what your analyzers need, then set the resource's default model deployments once.

**What I built:** A keyless REST gateway (`foundry_tools.py`) calls Content Understanding (GA api-version 2025-11-01, and a 2026-06-01 preview for agentic mode) with custom analyzers defined in code, plus gpt-5.4-mini for vision tasks with a schema, drawing both kinds of boxes over the image. Samples are an invented insurance claim: invoice, claim form, photos and a narrated video.

## Image Generation with gpt-image-2 (`/image-generation`)

**In one line:** generating and editing images (prompt, reference images, mask inpainting) with every API control, then provenance, watermarking and a brand-rules check before use.

**Key terms**

- **gpt-image-2**: the image model deployed in Foundry; it supports generation, edits with references and mask-based inpainting.
- **Inpainting mask**: a PNG the same size as the image where fully transparent pixels (alpha zero) mark the area to edit.
- **Generation controls**: size (1024×1024, 1536×1024, 1024×1536), quality, background and number of images (`n`).
- **Token billing for images**: text and image input tokens plus image output tokens; higher quality or larger size means more output tokens.
- **Content Credentials (C2PA)**: a signed provenance manifest embedded in the image (a `caBX` chunk in a PNG) saying an AI made it.
- **Visible watermark**: a label drawn on the pixels, which survives re-saving and screenshots, unlike metadata.
- **Visual policy check**: a multimodal model judging the image against brand rules a content filter does not know.

**Questions they could ask**

- **Q:** How do you prove an image was AI-generated, and what are the limits?
  **A:** Azure OpenAI embeds C2PA Content Credentials, which a verifier can check. But metadata disappears when the file is re-saved or screenshotted. So keep the original, and add a visible watermark where people need to see it.
- **Q:** The deployment returns 429 on the second image. Why, and how do you design for it?
  **A:** Image deployments have small per-minute capacity; at capacity 1 a second request within the minute is throttled. Wait out `retry-after`, queue requests, or request more quota. The lab waits up to a minute and reports the wait.
- **Q:** How would you enforce brand rules on generated images?
  **A:** Content filters catch harmful content, not "no real brands" or "prices in pounds". Run a multimodal model with a schema listing each rule and a pass or fail with a reason, and route failures to a person. Combine that with Content Credentials for provenance and a visible label.
- **Q:** What about video generation?
  **A:** The page explains it with code (text to video, image to video, remix of a finished video by id) but does not run it, because Sora 2 was refused as deprecated in both regions tried. The lesson is to check a model's lifecycle and retirement date before designing around it, especially for previews.

**What I built:** The backend calls `/openai/v1/images/generations` and `/images/edits` on a second AI Services resource in Sweden Central with an Entra token, saves images for re-editing, reads usage from each response for cost, checks for the C2PA chunk, draws a watermark with Pillow and runs a gpt-5.4-mini policy check with a schema.

## Search Ingestion and Relevance (`/search-pipeline`)

**In one line:** a push pipeline from mixed-media files to an Azure AI Search index, then keyword, vector, hybrid and semantic modes scored on labelled questions, and the index used as an agent's tool.

**Key terms**

- **Push vs pull ingestion**: push means your code extracts, chunks, embeds and uploads; pull means an indexer reads a data source on a schedule.
- **Indexer and skillset**: an indexer pulls from Blob, SharePoint or a database and runs a skillset of built-in skills (OCR, layout, split, key phrases, embeddings) and custom Web API skills.
- **Index projections**: write one search document per chunk from a skillset, so a parent file becomes many child documents.
- **Vector profile / HNSW**: the vector field's profile names an algorithm; HNSW is an approximate nearest-neighbour graph (fast, slightly lossy), against exhaustive KNN (exact, slower).
- **RRF hybrid scoring**: Reciprocal Rank Fusion merges the keyword and vector result lists by rank, not by raw score.
- **Semantic ranker**: reranks the top results with a language model and can return extractive captions and answers; needs a semantic configuration naming title, content and keyword fields.
- **Integrated vectorization**: a vectorizer on the index so the service embeds queries itself; needs the search service's managed identity to reach Azure OpenAI.
- **Hit@k and MRR**: relevance metrics; Hit@1 means the right source came first, MRR is the mean of 1/rank.

**Questions they could ask**

- **Q:** How do you choose between keyword, vector, hybrid and semantic search?
  **A:** Measure on your own labelled questions. Here keyword missed paraphrases ("report the damage" against "tell us about a claim") that vectors found, while exact codes like an invoice number suit keywords. Hybrid is the usual default; the semantic ranker put the right source first most often but dropped a long video transcript chunk out of the top five for one question.
- **Q:** How do you monitor ingestion quality and index health?
  **A:** Compare what the pipeline reported (chunks per source) with the index's document count and storage from the statistics API. Statistics lag uploads by a few seconds, so check after a short wait. Track relevance metrics over time against a fixed question set.
- **Q:** Push or indexer for production?
  **A:** An indexer suits data already in Blob, SharePoint or SQL that changes on a schedule: it handles change tracking and retries, and skillsets do enrichment. Push gives full control over chunking and enrichment and works for any source, at the cost of writing the orchestration. Either way, cache the extraction output, because it is the slow, costly step, and re-chunk or re-embed from the cache.
- **Q:** What are the limits of the Free tier?
  **A:** Three indexes, 50 MB, and the semantic ranker's free plan of 1,000 queries a month. Fine for a lab, but production needs Basic or above for capacity, an SLA with replicas, and private endpoints.
- **Q:** What does the semantic ranker do, and what did it change in your measurements?
  **A:** It is a second stage. The first ranking (BM25 or hybrid RRF) finds candidates; the semantic ranker rereads up to the top 50 with a language model, scores each from 0 to 4 (`@search.rerankerScore`), and can return extractive captions and an answer. It needs a semantic configuration naming the title, content and keyword fields, and it reads only part of each document, so put the key text in the prioritised fields and keep chunks moderate. In the lab's run (12 labelled questions, 15 chunks, Free tier, 10 November 2026) it lifted hybrid's hit@1 from 9/12 to 11/12: "What excess do I pay for water damage?" went from rank 3 to 1 and "How long do I have to report the damage?" from 2 to 1. In the same run it dropped the long video transcript chunk out of the top five, where hybrid had it third and vector search first. MRR was 0.92 against hybrid's 0.85, and it added about 50 ms a query (134 ms against 87 ms). Turn it on per query where precision at the top matters, and keep checking the questions it loses.
- **Q:** What were the four modes' numbers on the search lab?
  **A:** 12 labelled questions over 15 chunks from policy wording, documents, photos and a video, top 5, 10 November 2026. These are small numbers, so one question moves a score by 8 points.

  | Mode                     | Hit@1 | Hit@3 | MRR  | Average query                                                   |
  | ------------------------ | ----- | ----- | ---- | --------------------------------------------------------------- |
  | Keyword (BM25)           | 8     | 9     | 0.75 | 185 ms (ran first for each question, so it may include warm-up) |
  | Vector (HNSW)            | 10    | 12    | 0.92 | 80 ms                                                           |
  | Hybrid (RRF)             | 9     | 12    | 0.85 | 87 ms                                                           |
  | Hybrid + semantic ranker | 11    | 11    | 0.92 | 134 ms                                                          |

  Keyword never found the video for "What did the narrator say about the plumber's van?", and put "How long do I have to report the damage?" fourth because the policy says "tell us" rather than "report".

- **Q:** How do you keep a large vector index affordable in Azure AI Search?
  **A:** Vectors dominate the index. In the lab, 15 chunks of 1,536-dimension float32 vectors took 279,480 bytes of vector index, about 18.6 KB a chunk with the HNSW graph, against 6,144 bytes for the raw vector. Three levers: scalar quantisation to int8 (a quarter of the size), binary quantisation (a thirty-second), and, for text-embedding-3 models, truncating the vector to fewer dimensions (Matryoshka training keeps the first dimensions most informative). Compression loses a little accuracy, so oversample the candidates and rescore them with the full-precision vectors, and measure recall on your own questions before and after. Also set vector fields to not retrievable when nothing needs the raw vector back.
- **Q:** How do you measure groundedness with Azure's tools?
  **A:** The Azure AI Evaluation SDK's GroundednessEvaluator is an LLM judge that scores an answer against its context from 1 to 5; GroundednessProEvaluator uses Azure AI Content Safety and returns grounded or not. In the lab's cloud evaluation (5 November 2026, four answers) groundedness scored a made-up answer 2 out of 5 and failed it, while relevance passed the same answer, correctly, because it did answer the question. F1 failed a correct answer ("The excess for escape of water is £350." against "£350") because it only counts word overlap. The CI gate in `examples/foundry-cicd/eval_gate.py` runs groundedness and relevance on labelled cases after every deployment and fails the pipeline below its threshold; its last local run scored 5.00 on both. Use the built-in evaluators for a quick, comparable score; add claim-level checks and citation checks when you need to know which sentence is wrong.

**What I built:** Content Understanding extracts text from documents, photos and video; chunks of 900 characters with 100 overlap get Azure Language key phrases and text-embedding-3-small vectors (1536 dims, HNSW, cosine) and go into one index with a semantic configuration. A relevance panel scores the four modes, and gpt-5.4-mini gets one function, `search_claim_file`, that runs hybrid plus semantic search and answers with citations. All calls use Entra tokens.

## Translation, Text Analysis and Speech (`/translation-speech`)

**In one line:** translating with Azure Translator (glossary, transliteration, dictionary) or a language model (tone and terms), structured complaint analysis with a schema, and Azure Speech for transcription, phrase lists and speech translation.

**Key terms**

- **Azure Translator**: Text Translation v3.0; translates into several targets in one call and detects the source language.
- **Dynamic dictionary**: `<mstrans:dictionary translation="...">term</mstrans:dictionary>` markup that forces a term's translation in one request.
- **Transliteration**: changing script without changing language, such as Japanese into Latin letters.
- **Dictionary lookup**: alternative translations with back-translations, showing that one word has several meanings.
- **Phrase list**: a runtime hint telling the speech recogniser which names and terms to expect; no training needed.
- **Custom speech**: a trained speech-to-text model for domain vocabulary or acoustics, when phrase lists are not enough.
- **TranslationRecognizer**: the Speech SDK class that recognises speech in one language and returns text in another, which a neural voice can then speak.

**Questions they could ask**

- **Q:** Translator or an LLM for customer letters?
  **A:** Measure on your own text. Here gpt-5.4-mini kept the approved terms with correct grammar and a consistent formal tone, and cost less for one language. Translator handles many targets in one call and is predictable, but bills characters per target language, and its dynamic dictionary forced the term without fixing the article around it. For fixed terminology at scale, Custom Translator with a glossary is the more robust option.
- **Q:** How do you get the browser to use Azure Speech without exposing a key?
  **A:** The backend issues a short-lived token. With Entra, it gets a token with its own identity and passes it to the SDK as `aad#<resource id>#<token>`; that needs a custom domain on the Speech resource and the Cognitive Services Speech User role. The backend reuses a token for eight minutes and the page refreshes before it expires.
- **Q:** The recogniser keeps misspelling a street name. What do you do?
  **A:** Add a phrase list first: here "Harbour Rd." became "Harbour Road" with no training. If that is not enough, train and deploy a custom speech model with domain text or audio. Also check the locale: an en-US analyzer wrote "Harbor Road".
- **Q:** How do you turn a complaint in any language into something a regulated team can act on?
  **A:** Send it to a model with a JSON schema: category, tone, vulnerability signals, redress asked for, and the 56-day final response deadline, with the summary always in English. The schema makes it usable downstream, but check the words: it summarised "techo" as the roof rather than the ceiling.

**What I built:** The backend calls Translator v3.0 through the AI Services endpoint with Entra (keyless), one call per target when the glossary is on since its markup is per language. Speech runs in the browser with the Speech SDK and a backend token, and audio questions use Content Understanding's audio analyzer plus gpt-5.4-mini.
Profanity handling only covers what Translator classes as profanity, so it is not a content filter.

## Foundry Operations (`/foundry-operations`)

**In one line:** running AI on Foundry in practice: deployment types, quota, rate-limit headers, Azure Monitor metrics, security posture, an evaluation gate and an OpenTelemetry trace, all read live from the lab's own resources.

**Key terms**

- **Deployment types**: Global Standard (any region, most quota), Data Zone Standard (EU or US), regional Standard, Provisioned (PTU, reserved throughput), Global Batch (async within 24 hours at about half price), Developer (fine-tuned models, no hosting fee, no SLA).
- **Quota vs rate limit**: quota is per subscription, region, model and deployment type in TPM; assigning it to a deployment sets that deployment's TPM and RPM limits.
- **Rate-limit headers**: `x-ratelimit-remaining-tokens` and `x-ratelimit-remaining-requests` on every response, and `retry-after` on a 429.
- **Azure Monitor metrics**: AzureOpenAIRequests, ProcessedPromptTokens, GeneratedTokens, TimeToResponse, Ratelimit and BlockedCalls, read from `Microsoft.Insights/metrics`.
- **Security posture**: `disableLocalAuth` (keyless), `publicNetworkAccess`, managed identity and role assignments at the resource scope.
- **LLM-judge evaluators**: a model scores groundedness, relevance and coherence from 1 to 5 with a reason.
- **OpenTelemetry GenAI spans**: one span per step (embed, search, chat, safety) with token and timing attributes, exported to Application Insights with `configure_azure_monitor()`.
- **OIDC federated credentials**: the CI pipeline signs in to Azure with a GitHub token trusted for the main branch only, with no stored secret.

**Questions they could ask**

- **Q:** How do you design a release gate for an LLM app?
  **A:** Use several evaluators, because each misses something. Here the gate needs mean groundedness, relevance and coherence of 4.0 and token F1 of 0.3. The judge caught the invented and off-topic answers, while F1 alone would have failed a correct but longer answer. Then do error analysis: read the low rows and the judge's reasons before trusting a score.
- **Q:** Another team's deployment is eating your quota. How?
  **A:** Quota is shared across every resource in the subscription for that region, model and deployment type. Compare usage against the limit in the usages API, not just your own capacity, and agree allocations, use a different region or deployment type, or move to PTU for guaranteed throughput.
- **Q:** What does your CI/CD for Foundry look like?
  **A:** On a pull request it only compiles the Bicep, with no Azure sign-in. On main it signs in with OpenID Connect, shows a what-if, runs `azd provision`, then runs the evaluation gate, which fails the run below its thresholds. The pipeline identity has Contributor and can grant only the lab's own roles on its resource group, through a role-assignment condition. The page notes this workflow has not had its first GitHub run yet.
- **Q:** What would a production security review flag here?
  **A:** Keyless and a managed identity are in place, but public network access is still on. Production wants private endpoints, selected networks only, diagnostic logs to Log Analytics, and alerts on BlockedCalls, RAI metrics and time to response.
- **Q:** How do you find where latency comes from in a RAG request?
  **A:** Trace it. Each step is a span: embedding, search, chat, content safety. Here the model call was most of the time, and the search span showed what the answer was built from. In Foundry, the spans go to the project's connected Application Insights.

- **Q:** Walk me through gating a release end to end.
  **A:** A golden set, evaluators, thresholds and a pipeline that fails. The golden set holds real questions with the source each answer must come from and a reference answer, plus deliberate bad cases the gate must catch. Each prompt and model version is recorded with every result, so a score can be traced to what produced it. In CI the job signs in with OpenID Connect (no stored secret), runs the evaluators, and exits non-zero below a threshold, which stops promotion. The lab does this twice: `examples/foundry-cicd/eval_gate.py` runs in `.github/workflows/infra.yml` after `azd provision`, with 3 cases and minimum groundedness and relevance of 4.0, and passed locally at 5.00 and 5.00 on 5 November 2026. The `/foundry-operations` page runs a 6-case set with four metrics.
- **Q:** What did the gate actually catch, and what did each evaluator miss?
  **A:** On the page's 6 cases, run on 10 November 2026 with gpt-5.4-mini as judge, the means were groundedness 3.67, relevance 4.33, coherence 4.83 and F1 0.45, so the release was blocked. That is right: two answers are planted to fail. A slow-drip answer that contradicts the policy scored groundedness 1 but relevance 5, because it does answer the question. An off-topic answer about call-centre hours scored 1 for both, yet coherence 4. Content Safety's groundedness detection flagged the same two answers and passed the other four, so the two checks agreed on all 6. F1 failed a correct answer: "The excess for escape of water claims is £350" against the reference "£350" scores 0.20, under the 0.3 bar. That is why the gate uses means across metrics, and why you read the low rows before trusting any one score. The run took 5.6 seconds and cost $0.0068.
- **Q:** Which Microsoft Foundry evaluators would you use, and should they run locally or in the cloud?
  **A:** For RAG answers: groundedness (is every claim in the context), relevance (does it answer the question), coherence, and a reference-based score such as F1 or similarity where you have a gold answer. For safety: the content-harm evaluators (violence, hate and unfairness, sexual, self-harm), protected material, and indirect attack for content the agent reads. The Azure AI Evaluation SDK runs them locally in CI, and a cloud evaluation in the Microsoft Foundry project keeps the results and history beside the deployment. The lab's gate uses its own judge prompt with the same 1-to-5 scales, so it runs with only an Azure OpenAI endpoint and a role.
- **Q:** How do you set each threshold?
  **A:** From your own labelled data, per metric, never one number for all. Groundedness is the strictest because an unsupported claim is the costliest failure; the lab uses 4.0 out of 5. F1 gets a low bar (0.3) because correct but longer answers score low, as the £350 case shows. Calibrate the judge first: label 50 to 100 outputs yourself and check agreement, or the threshold measures the judge's taste rather than quality. Raise a bar only when a regression would have passed it.
- **Q:** Run the evaluation on every pull request, or nightly?
  **A:** Both, at different sizes. A small, fast set on every change to a prompt, model or retrieval setting, so a regression never merges; the lab's 6 cases take about 6 seconds and under a cent. The full golden set nightly or before a release, where minutes and a few dollars are fine. Keep each run's scores with the prompt and model version, so a drop shows which change caused it.
- **Q:** What happens after release?
  **A:** Online evaluation on real traffic. Trace every request (the lab records OpenTelemetry spans for embedding, search, chat and safety, exported to Application Insights), sample a share of production traces, and run the same evaluators on them on a schedule. Alert on falling groundedness, rising blocked calls and slower responses, and add every reported failure to the golden set so it can never come back unnoticed.

**What I built:** The service reads deployments, quotas, metrics and role assignments read-only from Azure Resource Manager with an Entra token, makes one small call to show the rate-limit headers, runs the evaluation with gpt-5.4-mini as judge plus Content Safety groundedness detection, and records a traced RAG answer with the OpenTelemetry SDK. Deployments are code in `infra/resources.bicep`.

## Video Translation (`/video-translate`)

**In one line:** upload a video and get subtitles and a spoken translation in step with it, through Azure Speech and Azure Translator, keyless.

**Key terms**

- **Fast transcription**: Azure Speech's batch-style transcription of a whole file, with each phrase's time and the detected language.
- **Language identification**: choosing the spoken language from a list of candidates.
- **WebVTT**: the subtitle format browsers show under a video.
- **Timing fit**: a translated phrase too long for its slot is spoken up to 1.5× faster.

**Questions they could ask**

- **Q:** Why translate phrase by phrase rather than the whole transcript?
  **A:** Each phrase keeps its start and end time, so subtitles and speech stay in step with the video. Translating the whole text at once would lose the timing.
- **Q:** How do you avoid paying twice?
  **A:** The transcript is kept per upload and each translation per language, so switching language only translates and speaks again.

**What I built:** ffmpeg to take out the sound, Azure Speech for transcription and neural voices, Azure Translator through the AI Services account with Entra sign-in, and downloads as WebVTT. Files stay in `generated/video-translate/`.

## One AI Architecture on Three Clouds (`/multicloud`)

**In one line:** a use case becomes building blocks first and products second; the blocks are the same on Azure, Google Cloud and AWS, and the page names them on each and turns requirements into decisions with reasons.

**Key terms**

- **Building block**: a job the system needs done (gateway, agent runtime, retrieval, model hosting), whichever product does it.
- **Workload identity**: a service proves who it is to another service without a stored key (managed identity, service account, IAM role).
- **Provisioned throughput**: reserved model capacity, paid whether used or not (PTUs on Azure, GSUs on Vertex AI, model units on Bedrock).
- **Data zone deployment**: the provider balances load across regions but keeps processing inside a zone such as the EU.
- **AI gateway**: an API gateway that counts tokens per caller, balances across model deployments and logs usage.
- **ADR**: an architecture decision record: the decision, the drivers and the reason, so it can be revisited.

**Questions they could ask**

- **Q:** How do you turn a use case into an architecture?
  **A:** Write down the drivers first: data residency, the client's existing cloud, latency, load shape, data sensitivity, team skills and budget model. Then list the blocks the use case needs and leave out the rest; a fixed RAG flow needs no agent runtime. Only then name products, on the cloud the client already runs. Each choice goes in an ADR with its driver.
- **Q:** What actually differs between Azure, Google Cloud and AWS for GenAI?
  **A:** Product names map almost one to one. The real differences are identity (managed identity, service accounts, IAM roles), capacity models, where a model may run under residency rules, private networking (private endpoints, Private Service Connect with VPC Service Controls, PrivateLink) and whether the safety filter works for any model. Those are what break a design copied from one cloud to another.
- **Q:** When would you buy provisioned throughput?
  **A:** When load is high, steady and measured, so the reserved capacity stays busy and latency must be predictable. Size it for the steady base and send the excess to pay-as-you-go through the gateway. For spiky or unmeasured load, stay on pay-as-you-go with per-caller token limits and failover.
- **Q:** How do you meet a "data must stay in the UK" requirement with LLMs?
  **A:** Use regional deployments in a UK region, not global or multi-region endpoints. Check that each model is actually served there before committing, because new models reach single regions last. Regional processing can cost more, and logs, search indexes and backups must stay in the region too.
- **Q:** Should we go multi-cloud?
  **A:** Usually not by default. A second cloud is justified by a client or regulator mandate, a model that isn't served on your cloud in your region, or data too large to move. Its cost is a second identity model, egress, two on-call skill sets and two sets of tooling. Price alone rarely pays for that, and resilience is normally met with a second region.
- **Q:** Where does Databricks fit next to a hyperscaler?
  **A:** It runs on all three and takes over the data, pipeline, feature, registry and often serving blocks under one catalogue (Unity Catalog), with lineage from source table to served model. Identity, networking and the customer-facing API stay with the host cloud. It suits teams that already work in Spark and SQL.
- **Q:** How do you keep an AI system portable without building for every cloud?
  **A:** Four cheap habits from day one: one model interface in the code, tables in Delta or Iceberg, the app in containers deployed from infrastructure as code, and OpenTelemetry traces. A later change of model, region or cloud then becomes mostly configuration.
- **Q:** Where do agent frameworks fit in the architecture?
  **A:** In the orchestration block. Microsoft Agent Framework, Google ADK, LangGraph, LlamaIndex or Strands provide the tool loop and state. A managed runtime (Foundry Agent Service, Vertex AI Agent Engine, Bedrock AgentCore) hosts it with sessions, identity and tracing. The framework choice is mostly portable; the runtime ties you to a cloud.

**What I built:** a page that draws five use cases as the same 13 building blocks, names every block on Azure, Google Cloud, AWS and Databricks with what differs, shows keyless Claude client code for each platform, turns eight drivers into ADR-style decisions with tested rules, compares the six differences that change a design, and checks whether a second cloud is worth its cost.
