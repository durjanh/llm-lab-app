# Agent SDKs compared

The same five tasks in sixteen Python SDKs, so you can read how each does structured output, tool calling, MCP, an autonomous agent with human approval, and multi-agent work. Seven of them (LangGraph, Microsoft Agent Framework, Claude, OpenAI Agents, Google ADK, CrewAI, Bedrock Agents) also do seven more, so each has a ladder from one call to an autonomous harness: hello (00), streaming (06), memory across turns (07), a workflow with parallel steps and an evaluator loop (08), retrieval over a handbook (09), tracing (10) and an autonomous harness with permission rules, a sub-agent, limits and a stop hook (11, `shared/harness.py`). The lab's `/agent-frameworks` page shows them all, by company, with search and a designer that writes code for what you want to build from a framework's examples.

- **[CHEATSHEET.md](CHEATSHEET.md)**: the comparison, concept by concept, with gotchas and which to choose.
- **[TASKS.md](TASKS.md)**: the tasks and their checks.
- **[RESULTS.md](RESULTS.md)**: the last results (and `RESULTS.json`, the same table with the day each result was run, which the agent frameworks page reads; `--only` reruns date only what they ran).
- `shared/`: the tools, data, prompts, checks and config every SDK uses, plus the delivery handbook and its retriever (`handbook.py`, task 9) and the trace every framework fills (`trace.py`, task 10). The tools and data are the engagement tracker from `examples/mcp`, so task 3 calls the same tools over MCP.
- One folder per SDK: `openai`, `openai-agents`, `claude`, `agent-framework`, `semantic-kernel`, `autogen`, `langchain`, `langgraph`, `crewai`, `strands`, `pydantic-ai`, `agno`, `camel`, `llamaindex`, `google-adk`, `bedrock-agents`. Each has the five scripts, `requirements.txt` (exact versions) and `NOTES.md`. Two folders call a provider's own product and print `SKIP` without its account: `gemini/` (the Gemini API with `google-genai`; set `GEMINI_API_KEY`) and `codex/` (OpenAI Codex through `codex exec`; install the Codex CLI and sign in; standard library only, so it runs on the lab's `.venv`). Neither has been run on the lab's machine. `agent-framework` also has `06_responses.py`, which compares Chat Completions with the Responses API under the same agent (`AF_API=responses` runs any of its tasks on Responses).

## Run

Each SDK has its own Python 3.12 environment, because several pin conflicting versions of the same packages (AutoGen needs the MCP SDK 1.x, others take 2.x).

```sh
cd examples/sdks/langgraph
python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python 02_tools.py
.venv/bin/python 04_agent.py            # asks you before the agent writes; --auto-approve for unattended runs
```

All of them, writing RESULTS.md and RESULTS.json (failed runs' output goes to `logs/`):

```sh
python examples/sdks/run_all.py              # every folder that has a .venv
python examples/sdks/run_all.py claude crewai
python examples/sdks/run_all.py --only 09_rag          # rerun one task; the other results stay
python examples/sdks/run_all.py --jobs 4               # four SDKs at once (each SDK's tasks still in turn)
```

A folder whose `requirements.txt` lists no packages (only comments, as `codex/`'s does) has no `.venv` of its own: it runs on the lab's root `.venv`, and the page shows that command. The handbook's passage embeddings for task 9 are kept in `generated/sdk-handbook/`, so a run embeds only its question.

Needs the lab's `.env` (`AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENTS`; `ANTHROPIC_API_KEY` for the Claude, Strands and PydanticAI folders (Strands and PydanticAI run on `claude-haiku-5-5`)) and `az login`. The MCP server runs with the lab's own `.venv`. `bedrock-agents` needs an AWS account with Bedrock model access (`AWS_PROFILE`, `AWS_REGION`); without one each of its scripts prints `SKIP <task>: ...` and exits 0, and `--dry-run` checks its first request offline. A full run of every script takes about ten minutes and costs about a dollar.

## Run on the local model, for free

`SDK_MODEL=local` sends every framework's calls to the open model on this machine (Docker Model Runner, `tools/local-model.sh`) instead of Azure OpenAI and Claude, and task 9's embeddings to the local embedding model. It is free and slower, and a small model can fail a check the hosted models pass. `run_all.py` then writes `RESULTS-local.md` (and `.json`), which git ignores, so the hosted results the page shows stay as they are. It checks the server once and tells each script so, and runs one SDK at a time whatever `--jobs` says.

```sh
SDK_MODEL=local python examples/sdks/run_all.py --only 00_hello,02_tools langgraph
SDK_MODEL=local SDK_LOCAL_MODEL=ai/gpt-oss:20b examples/sdks/langgraph/.venv/bin/python examples/sdks/langgraph/02_tools.py
```

The local model is the one the lab already uses (`LLM_LAB_LOCAL_MODEL`, else `ai/qwen3.5:9b-q4_K_XL`), so a run does not load a second large model beside it: two at once can run the machine out of memory, and the server then answers every call with "Compute error". When no local server answers, the run falls back to the hosted models, with Claude Haiku for the Claude folder, and says so. The Claude folder sends the same requests to the local server's Anthropic-compatible API, where Claude-only features (search results with citations, structured output, server-side fallback) may not work. Bedrock Agents cannot run locally: it is AWS's hosted service.
