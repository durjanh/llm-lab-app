# Tools

| Script | What it does |
| --- | --- |
| `setup-local.sh` | Sets up everything the lab runs in Docker on a new machine, in order: `vector-db.sh`, `local-model.sh --embed`, `local-model.sh --core`, `local-model.sh --medical`, `local-model.sh`, `sandbox.sh`, then `shop-data.sh` (filling the shop only if it is empty), `vector-samples.sh`, `northwind.sh`, `genie.sh` and `vector-index.sh`. Safe to run again after a restart or a change; never edits `.env`, but lists the lines it still needs. `--no-chat-model`, `--no-data`. |
| `setup-envs.sh` | Sets up the Python 3.12 environments that some labs run in (`claude-agent-sdk`, `tabular`, `lora`, `image-to-3d`, `voice-agent`). With no arguments it lists them; `all` sets up every one; `check-hf` checks the Hugging Face sign-in and the gated models Idol needs. See the main README, "Labs with their own environment". |
| `local-model.sh` | Runs an open model with Docker Model Runner, for `LLM_LAB_LOCAL_MODEL`, with its context (`LLM_LAB_LOCAL_CONTEXT`, 100k by default). `--embed` pulls the embedding model; `--core` the small "cognitive core" model (`LLM_LAB_CORE_MODEL`, Qwen 3.5 0.8B) for `/cognitive-core`; `--medical` MedGemma 4B (`LLM_LAB_MEDICAL_MODEL`), trained on medical images, for `/scan-explainer`. |
| `sandbox.sh` | Runs the coding agent's sandbox image in Docker on `127.0.0.1:8099`, for `LLM_LAB_SANDBOX=docker`. |
| `vector-db.sh` | Runs PostgreSQL with pgvector in Docker, for `/vector-db`. |
| `shop-data.sh` | Sets up and fills the Shopping Assistant's database (`/shop-assistant`) without the page: starts PostgreSQL and the embedding model, creates or upgrades the `shop` schema, generates an invented shop (`generate 20000`), adds returns to one made without them (`returns`), imports your own files (`import products f.jsonl`), embeds pending products (`embed`) and builds the vector index (`reindex`). Every command is safe to run again (below). |
| `northwind.sh` | Downloads Microsoft's Northwind Traders sample once into `generated/northwind/` (not kept in the repository), runs it only if its SHA-256 matches the reviewed one, and loads it into the `northwind` schema for Genie's second space. `scale N` adds invented orders until there are N order lines (`scale 5000000` takes under a minute; 0 removes them); `load --concurrency 20 --rounds 5` runs the space's benchmark queries many at once as one person's reader and reports their times, timeouts and refusals; `reload` loads the file afresh. No paid calls. |
| `genie.sh` | Makes Genie's curated read-only views, the row-level security under them and a login for each person, which runs the model's SQL for them, for every space whose data is loaded (`setup shop` or `setup northwind` for one). Makes the tables of dashboards and saved answers, counts and stores how much data there is, and loads the shop's policy documents. `status` lists each space's views and rows. Safe to run again; no paid calls. |
| `vector-samples.sh` | Loads the sample documents into the vector database without the page: the `/vector-db` sets (`handbook`, `medassist`, `restricted` with their access groups, `shop` policies, `tickets` with regions, dates and metadata, and `reviews` for diversified search) and the `/graphrag` corpus. Safe to run again (a document replaces itself); no paid calls. Building the GraphRAG graph stays on its page, because it calls a model. |
| `vector-index.sh` | Builds the half-precision HNSW index (`halfvec`, about half the full index's size) beside each vector table, drops it, or measures recall as `hnsw.ef_search` rises for one collection (`recall tickets`): the same code as the `/vector-db` index lab. Safe to run again (a built index is skipped; builds run one at a time with `CONCURRENTLY`, so searches carry on); no paid calls. |
| `deploy-frontend.sh` | Builds the frontend and deploys it to the lab's Azure Static Web App, the public site linked from the main README. Each build gets a version shown in the footer, the date and which deploy of the day it is (`v20261209.1`), counted from the live site's `version.json`. Only the pages go there, not the backend. Uses your `az login`; the deployment token is fetched for the run and never printed. Run it after changing the frontend, or let `.github/workflows/deploy-frontend.yml` run it on each push to main that changes the frontend or `examples/sdks/`. |
| `site-pipeline.sh` | Lets GitHub Actions deploy the public site: makes the app registration `llm-lab-site-deploy`, trusted for this repository's main branch only (OpenID Connect, no stored credential) and allowed to change that one Static Web App, and stores the workflow's settings (`SITE_*`) as repository secrets, because the repository and its run logs are public. Safe to run again; `--delete` removes it all, and the workflow then skips its deploy. Needs `az login` and `gh auth login`. Deploying from your machine with `deploy-frontend.sh` needs none of it. |
| `ci.sh` | The lab's CI, as GitHub Actions runs it (`ci.py`): the backend, frontend and stack checks, each skipped when its files are unchanged since it last passed (kept in `generated/ci-cache/`). `--since origin/main` runs only what a branch changes, `--all` ignores the cache, `--list` says what would run, `--coverage` adds the changed-lines gate. |
| `coverage.sh` | Every area's tests with coverage (or the areas named), then fails on any line changed since `BASE` (default `origin/main`) that no test runs; `--report` lists them. Runs `ci.py --coverage`, so an unchanged area reuses its kept report. |
| `ci_fix.py` | The CI-fixing agent's helper for `.github/workflows/ci-fix.yml`: counts the branch's fix rounds, builds the agent's prompt from the failed log, refuses changes to the CI and deleted tests, and writes the pull request comment. |
| `eval_gate.py` | Runs an `/eval-harness` dataset (its JSON, from the page) on one or more models and exits 1 when the gate fails, for CI: `python tools/eval_gate.py ds.json --model claude-haiku-5-5 --threshold 0.9 [--baseline RUN_ID]`. Uses the backend's harness and `.env`, keeps the run with the page's, and makes paid calls up to `--budget`. |
| `software_maps.py` | Takes the snapshot of GitHub and Hugging Face that `/software-eras` draws, into the page's `data/` folder, which is committed: the 3,000 most starred repositories with their topics, and about 13,000 models with the models they were made from. Reads public listings without an account, at GitHub's ten searches a minute (about four minutes; `models` alone takes ten seconds). Safe to run again: a file is replaced only by a complete new one. Entries marked as adult are left out. |
| `export_gpt2_explainer.py` | Rebuilds the GPT-2 model with its internals exposed (below). |

# The shop's database

`shop-data.sh` runs `shop_data.py`, which uses the backend's own shop code and `.env`, so what it makes is exactly what the page makes. On a new machine, or after cloning:

```sh
./tools/shop-data.sh                 # starts PostgreSQL (vector-db.sh) and the embedding model, creates the schema
./tools/shop-data.sh generate 20000  # or 100000 or 1000000 (about 1.5 hours of embedding on a Mac)
./tools/shop-data.sh status
```

Run it again whenever something changes:

| You changed | Run |
| --- | --- |
| Nothing yet: new machine or a fresh clone | `./tools/shop-data.sh`, then `generate <size>` |
| The schema (`shop_schema.py`; bump `SCHEMA_VERSION`) | `./tools/shop-data.sh`: it brings the schema up to date, as the backend does when it starts |
| Your own products, shoppers or orders | `./tools/shop-data.sh import <kind> <file>`, where the kind is `products`, `customers` or `orders` (JSON Lines or CSV). Rows with the same id are replaced; a file with any bad row is refused whole, with each row's reason |
| Products while the backend was stopped, or `LLM_LAB_LOCAL_EMBED_MODEL` | `./tools/shop-data.sh embed`: it embeds only what is new, changed, or made with another model. While the backend runs, its worker does this by itself |
| Some products failed to embed | `./tools/shop-data.sh embed --retry` |
| The generator (`shop_data.py`: wording, attributes, prices) | `./tools/shop-data.sh refresh`: it rewrites the generated products and re-embeds only those whose text changed, keeping shoppers, orders and stock. It overwrites Lab tab edits to generated products; `generate <size>` starts again from nothing instead |
| A shop generated before the generator made returns | `./tools/shop-data.sh returns`: it adds invented returns to delivered orders (more for clothing than the rest) and changes nothing else. A line that already has a return is left alone, so it is safe to run again |
| A generation was stopped (Ctrl+C, a restart) | The same `generate <size>` again: it carries on from the last batch |

`generate` replaces every shopper, basket and order, so it refuses while the backend is running unless you add `--force` (or use the page's Lab tab). The script and the backend share a lock in the database, so only one of them generates or imports at a time; the other says so and waits for you to try again.

The vector index is built with parallel workers, which need more shared memory than Docker gives a container by default. `vector-db.sh` gives new containers 1 GB; on one made before that, the index builds without workers instead (slower), and `vector-db.sh` says how to recreate the container with its data kept.

# Exporting GPT-2 with its internals

The standard browser build of GPT-2 only returns next-token scores. `export_gpt2_explainer.py` builds a version that also returns every value the Transformer Explainer draws: token and position embeddings, each layer's queries, keys and values, attention weights, the attention projection, residuals, layer-norm outputs, the MLP before and after its projection, block outputs, the final state and the logits.

The result is `models/gpt2-explainer/gpt2-explainer-q8.onnx`, about 134 MB, plus `manifest.json`. The model file is too large for git, so `models/` is ignored and this script is how you rebuild it.

## Rebuild the model

```sh
python3 -m venv .venv-export && source .venv-export/bin/activate
pip install -r tools/requirements.txt
python tools/export_gpt2_explainer.py
```

It downloads `openai-community/gpt2` from Hugging Face, which is about 550 MB. Options:

- `--out <folder>` sets where the model goes. The default is `models/gpt2-explainer`.
- `--work <folder>` keeps the full-precision intermediate file. By default it uses a temporary folder.

## What the script checks

1. Its own PyTorch module against the Hugging Face reference model, on three prompts.
2. The full-precision ONNX export against PyTorch.
3. The 8-bit model against full precision, including that the top five next tokens agree.

The numbers are written to `manifest.json` under `validation`. On the shipped model, logits matched the reference to within about 0.0003, and the top five tokens matched on every prompt.

## Using it

The explainer's "GPT-2 full internals" option loads this file with onnxruntime-web. The backend serves the `models/` folder, so start it and open the explainer:

```sh
python -m backend   # then open http://localhost:8000/transformer
```
