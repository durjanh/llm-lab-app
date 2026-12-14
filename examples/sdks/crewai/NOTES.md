# CrewAI
- Package(s) and version: `crewai` 1.15.33 with `crewai-tools` 1.15.33, `azure-ai-inference` 1.0.0b9 (CrewAI's native Azure provider), `mcp` 1.30.0; Python 3.12
- Status: CrewAI Inc.; open source (MIT), actively developed. 1.x has native provider clients (OpenAI, Azure, Anthropic, Bedrock, Gemini) instead of going through LiteLLM.
- Model and sign-in used here: Azure OpenAI `gpt-5.4-mini`, `LLM(model="azure/gpt-5.4-mini", endpoint=..., api_version=..., credential_scopes=["https://cognitiveservices.azure.com/.default"])` with no API key, so CrewAI uses `DefaultAzureCredential` (az login)

Run: `python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt`, then `.venv/bin/python 00_hello.py` … `11_harness.py` (`04_agent.py --auto-approve`). Shared setup (telemetry off, the Azure LLM, the tool wrapper) is in `crew_common.py`.

## Cheatsheet
| Concept | How in this SDK (short code or API names) |
|---|---|
| Structured output | `Task(..., output_pydantic=Triage)`; read `crew.kickoff().pydantic` |
| Define a tool | `@tool("name")` from `crewai.tools` on a typed, docstringed function (or subclass `BaseTool`); name, docstring and type hints become the schema |
| Tool loop | CrewAI's agent executor runs it: `Crew(agents, tasks).kickoff()` → the agent calls tools until it can answer the task's `expected_output` |
| MCP | `Agent(mcps=[MCPServerStdio(command, args, tool_filter=create_static_tool_filter(allowed_tool_names=[...]))])` from `crewai.mcp`; also `MCPServerHTTP`/`MCPServerSSE`, and `MCPServerAdapter` in crewai-tools |
| Human approval before a tool | A hook: `@before_tool_call(tools=["log_risk"])` from `crewai.hooks`; return `False` to block the call, `None` to allow (the hook context also has `request_human_input`). `Task(human_input=True)` asks for feedback on a task's output instead |
| Step limit / stop | `Agent(max_iter=12, max_execution_time=300)`; also `max_rpm`, and `Task(guardrail=...)` to validate outputs |
| Multi-agent | `Crew(agents=[...], tasks=[...], process=Process.sequential)` with `Task(context=[earlier_task])`; `Process.hierarchical` adds a manager agent; `Flow` for event-driven pipelines |
| Tracing / observability | `@before_tool_call` / `@after_tool_call` and LLM hooks, the event bus, `verbose=True`; CrewAI's hosted tracing (opt-in), or OpenTelemetry |
| Hello / one call | `LLM(...).call(prompt)`: the provider client with no Agent, Task or Crew |
| Streaming | `Crew(..., stream=True).kickoff()` returns a streaming output: iterate `StreamChunk`s (`chunk_type` TEXT or TOOL_CALL, `content`, `tool_call.tool_name`), then `.result.raw`. Lower level: `LLM(stream=True)` plus `LLMStreamChunkEvent` on the event bus |
| Memory | `memory=True` is long-term similarity recall and needs an embedder (unverified with Entra; the providers take keys). For a conversation: `Flow[ChatState]` with `@persist(SQLiteFlowPersistence())`; kick off with `inputs={"id": thread}` to restore, and pass `state.messages` to `Agent.kickoff(messages)` |
| Workflow | `Flow[State]`: `@start()`, `@listen("a")` twice for parallel, `@listen(and_(x, y))` to join, `@router(m)` returning a label that other methods `@listen("label")`; typed verdict from `LLM.call(prompt, response_model=Review)` |
| RAG | A `@tool` that wraps the retriever; the agent calls it. Or `Agent(knowledge_sources=[...])`, which uses CrewAI's own embedder (not tried) |
| Tracing | `BaseEventListener.setup_listeners(bus)` with `@bus.on(LLMCallStartedEvent / LLMCallCompletedEvent / ToolUsageFinishedEvent)`; the completed event has `usage` (prompt_tokens, completion_tokens). Hosted: CrewAI AMP tracing, or OpenTelemetry |
| Autonomous harness | Global `@before_tool_call` (limits, `gate()`; return `False` to refuse) and `@after_tool_call` (`trim()`; return a string to replace the result) cover every agent; sub-agent = a `@tool` whose body runs a fresh `Agent(...).kickoff(question).raw`; stop hook = `Task(guardrail=fn, guardrail_max_retries=N)` with `fn(output) -> (False, note)` or `(True, output)`; `max_iter` caps steps |
| Deploy | Own FastAPI service around `crew.kickoff()` or `flow.kickoff()` (not tried here); CrewAI AMP hosts crews and flows (`crewai deploy`; unverified, needs an account) |
| Azure OpenAI with Entra | No `api_key` → `DefaultAzureCredential`; pass `credential_scopes=["https://cognitiveservices.azure.com/.default"]` |

## Gotchas found while building this
- **Telemetry is on by default**: CrewAI sends anonymous usage telemetry, and on a first run offers to collect traces. Switched off in `crew_common.py` with `CREWAI_DISABLE_TELEMETRY=true`, `CREWAI_TRACING_ENABLED=false` and `OTEL_SDK_DISABLED=true`.
- **String annotations break tool schemas**: the shared tools use `from __future__ import annotations`, and `@tool` builds a pydantic model from the raw annotations, failing with "`Search_Engagements` is not fully defined; you should define `Literal`". `crew_common.as_tool` wraps each function with resolved type hints and removes `__wrapped__` (otherwise signature inspection follows it back to the strings).
- **Credential scope**: without `credential_scopes`, the Azure AI Inference client asks for a token for its own default scope, which Azure OpenAI does not accept; Azure OpenAI needs `https://cognitiveservices.azure.com/.default`.
- **Endpoint**: give the resource endpoint (`https://<resource>.openai.azure.com`); CrewAI appends `/openai/deployments/<deployment>` itself from the `azure/<deployment>` model name.
- **Approval is a hook, not a tool feature**: blocking returns an error to the agent, which then reports that it could not complete the write (tested: declining leaves the register unchanged).
- **Crew streaming yields `StreamChunk`s, not frames**: `chunk.channel` does not exist; use `chunk.chunk_type`. A tool call arrives in several chunks, so print the name only when `tool_call.tool_name` is set. Without iterating to the end, `.result` raises.
- **Flow listener cannot share its own name as a label**: `@listen("revise")` on a method called `revise` is rejected as an infinite loop. The router returns `"needs_revision"`, and `revise` is itself a `@router` returning `"revised"`, which `review` listens to with `or_`. Listening to the same label from both `review` and `revise` runs them at once, on the old draft.
- **Flow console panels**: every flow prints boxes to the terminal; `Flow(suppress_flow_events=True)` silences them.
- **Flow memory**: kicking off a `Flow` with the same `id` only restores state when a persistence backend is passed (`Flow(persistence=store)`) and a method is decorated `@persist(store)`.
- **`LLM.call(..., response_model=Model)`** returns the parsed Pydantic object (it uses `instructor`), which suits a one-off verdict inside a Flow step.
- **Event handlers**: the completed LLM event's `usage` has `prompt_tokens` and `completion_tokens`; the tool finished event carries `started_at` and `finished_at`.
- **A blocked tool call loses its reason**: a `before_tool_call` hook returning `False` makes CrewAI answer only "Tool execution blocked by hook. Tool: <name>". The after hook still runs for a blocked call, so `11_harness.py` keeps the gate's reason from the before hook and returns it from the after hook, which replaces the result the model sees.
- **`crew_common.as_tool` gives an empty argument schema on 1.15.33**: `@tool` now reads `inspect.signature`, and with `__wrapped__` deleted that is `(*args, **kwargs)`, so the model is sent a tool with no parameters (read tools worked because it guessed the names; `log_risk` was called with `{}`). `11_harness.py` has its own `as_tool` that sets `wrapper.__signature__ = inspect.signature(func, eval_str=True)`. The shared helper should do the same.
- **Hooks are global**: `@before_tool_call` / `@after_tool_call` without `tools=` apply to every agent in the process, including an `Agent.kickoff` run inside a tool, so one gate covers the main agent and its sub-agent.
- **`Agent.kickoff(question)`** returns `LiteAgentOutput`; `.raw` is the text. Each call starts with an empty context.
- Harmless warning on every call: "Using an approximate input token count for model 'gpt-5.4-mini'".

## Results
| Task | Result | Time |
|---|---|---|
| 01_structured | PASS (repairs, high) | 3.9 s |
| 02_tools | PASS (ENG-101, 53.3%) | 3.4 s |
| 03_mcp | PASS (ENG-101, 53.3%) | 6.4 s |
| 04_agent | PASS (one risk on ENG-107, medium, Eleni Papadakis; declining blocks it) | 5.6 s |
| 05_multi_agent | PASS (Northgate, £96,000 / 53.3%) | 3.3 s |
| 00_hello | PASS (113 characters) | 2.2 s |
| 06_streaming | PASS (106 chunks, ENG-101, 53.3%) | 4.2 s |
| 07_memory | PASS (second turn used the first; new thread forgot) | 8.7 s |
| 08_workflow | PASS (gather, both parallel steps, review) | 3.5 s |
| 09_rag | PASS (delivery director, 24 hours, [HB-3]) | 4.3 s |
| 10_tracing | PASS (7 spans: 3 model, 4 tool, with tokens) | 3.8 s |
| 11_harness | PASS (ENG-107 medium logged; ENG-101 high refused by the gate and reported; research used; stop hook ran) | 9.3 s |

Times are from the shared check's clock (process start to check), Azure OpenAI gpt-5.4-mini, 30 October 2026 for 01 to 05, 10 December 2026 for 00 and 06 to 11 (second of two runs each, all passing).
