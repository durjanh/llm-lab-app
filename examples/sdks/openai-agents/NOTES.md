# OpenAI Agents SDK
- Package(s) and version: `openai-agents` 0.24.0 (on `openai` 3.41.0; `mcp` 2.3.0)
- Status: OpenAI's agent framework (successor to Swarm), actively developed, pre-1.0.
- Model and sign-in used here: Azure OpenAI `gpt-5.4-mini` via `OpenAIChatCompletionsModel` with an `AsyncOpenAI` client on the v1 endpoint and an async Entra token callable. OpenAI tracing switched off (`set_tracing_disabled(True)`): its default exporter sends traces to OpenAI's platform with an OpenAI key.

## Cheatsheet
| Concept | How in this SDK (short code or API names) |
|---|---|
| Structured output | `Agent(..., output_type=PydanticModel)` → `result.final_output` is the model instance |
| Define a tool | `@function_tool` or `function_tool(fn)`: schema from signature + docstring (Google, NumPy or Sphinx style) |
| Tool loop | **The SDK**: `Runner.run(agent, input)` / `Runner.run_sync(...)` |
| MCP | `async with MCPServerStdio(params={"command", "args"}) as s: Agent(..., mcp_servers=[s])` (also `MCPServerStreamableHttp`, `MCPServerSse`, and hosted MCP tools on the Responses API) |
| Human approval before a tool | `function_tool(fn, needs_approval=True)` (or a callable) → run stops with `result.interruptions`; `state = result.to_state(); state.approve(item)` / `state.reject(item)`; `Runner.run(agent, state)` resumes |
| Step limit / stop | `Runner.run(..., max_turns=N)` → raises `MaxTurnsExceeded` |
| Multi-agent | `Agent(handoffs=[other])` (control passes over), or `agent.as_tool(...)` (a manager calls specialists and keeps control) |
| Tracing / observability | Built-in tracing (spans per agent, tool, handoff) to OpenAI's dashboard by default; `add_trace_processor(...)` for your own exporter; `RunHooks` / `AgentHooks` for callbacks (`on_tool_start`, `on_handoff`…); also guardrails (`input_guardrails`, `output_guardrails`, tool guardrails) |
| Hello / one call | `await Runner.run(agent, prompt)`; usage in `result.context_wrapper.usage` (`input_tokens`, `output_tokens`, `requests`) |
| Streaming | `run = Runner.run_streamed(agent, input)`; `async for event in run.stream_events()`: `raw_response_event` with `ResponseTextDeltaEvent` (`.delta`) for text, `run_item_stream_event` with `event.item.type == "tool_call_item"` for tool calls |
| Memory | `session=SQLiteSession("id")` (in memory, or a file path) passed to `Runner.run`; another id is a fresh conversation; `await session.get_items()` |
| Workflow | no graph: code orchestration with `asyncio.gather(Runner.run(...), ...)`; a reviewer `Agent(output_type=Review)`; a plain loop to revise |
| RAG | a `function_tool` over the retriever; `FileSearchTool` needs OpenAI-hosted vector stores, so not used here |
| Tracing | `TracingProcessor` subclass with `on_span_end`, registered by `set_trace_processors([...])` (replaces the OpenAI exporter); span data `GenerationSpanData` (`model`, `usage`) and `FunctionSpanData` (`name`, `input`) |
| Autonomous harness | `@tool_input_guardrail` (`Limits.check()` + `gate()`; refuse with `ToolGuardrailFunctionOutput.reject_content(reason)`) and `@tool_output_guardrail` (`trim`) set on each `FunctionTool` (`t.tool_input_guardrails = [...]`); sub-agent is `agent.as_tool(...)` (a fresh run per call, guardrails settable on it too); stop hook is a loop after `Runner.run`: `to_input_list()` + `stop_note` as a user message; `max_turns` and `Limits` cap the run |
| Deploy | not verified: the SDK is a library, so it deploys as any Python service (container, Functions); not tried here |
| Azure OpenAI with Entra | `OpenAIChatCompletionsModel(model=deployment, openai_client=AsyncOpenAI(base_url=f"{endpoint}/openai/v1/", api_key=async_token_fn))`, or `set_default_openai_client(...)` + `set_default_openai_api("chat_completions")` |

## Gotchas found while building this
- `AsyncOpenAI` wants `api_key` as an *async* callable; wrap the sync Entra token provider.
- Tracing to OpenAI is on by default and needs an OpenAI key to export; with Azure only, switch it off (as here) or add your own trace processor.
- Approval is a pause and resume, not a callback: keep `result.to_state()` and pass the state back to `Runner.run`.
- `RunHooks.on_tool_start` gets a `ToolContext` with `tool_name` and `tool_arguments` for function tools; for the MCP task this script reads the calls from `result.new_items` after the run.
- `_common.py` calls `set_tracing_disabled(True)`, which also stops custom processors: `10_tracing.py` calls `set_tracing_disabled(False)` after importing it, and `set_trace_processors([...])` so the OpenAI exporter is gone.
- Span `started_at` and `ended_at` are ISO strings, not numbers; a generation span's `usage` is a dict with `input_tokens` and `output_tokens` (present with the chat completions model on Azure).
- Streaming text arrives as Responses-API events even through `OpenAIChatCompletionsModel`, so `ResponseTextDeltaEvent` is the type to test for.
- Calling `Runner.run` from `asyncio.gather` is safe: runs share no state apart from the agent object. `SQLiteSession()` in memory is lost at exit.
- `FileSearchTool` and the other hosted tools need the Responses API on OpenAI; they are not available through Azure chat completions here.
- Tool guardrails are set per tool, not per agent or run, so set them on every `function_tool` and on the `as_tool` result. `data.context.tool_name` and `tool_arguments` (a JSON string) are what `gate()` needs; `data.output` is the tool result in an output guardrail.
- A tool output guardrail cannot replace the output; `reject_content(message)` is the way to swap what the model reads (used for `trim`). An exception raised in a guardrail (`LimitReached`) propagates out of `Runner.run`.
- Output guardrails (agent level) can only trip a run, not send the answer back, so the stop hook is code after `Runner.run`.
- `log_risk` for this task is `function_tool(engagements.log_risk)` without `needs_approval`: the gate decides, since no one is present.

## Results
| Task | Result | Time |
|---|---|---|
| 01_structured | PASS | 1.8s |
| 02_tools | PASS | 5.8s |
| 03_mcp | PASS | 6.3s |
| 04_agent | PASS (approval interrupt + resume; rejecting leaves no write) | 6.3s |
| 05_multi_agent | PASS (handoff researcher → writer) | 4.1s |
| 00_hello | PASS (usage printed: in=23 out=26) | 1.2s |
| 06_streaming | PASS (52 to 74 text chunks, tool calls shown) | 3.6s |
| 07_memory | PASS (SQLiteSession; new session forgets Alex) | 8.4s |
| 08_workflow | PASS (asyncio.gather, reviewer approved first time) | 3.8s |
| 09_rag | PASS (function tool; cites HB-3 and HB-2) | 6.1s |
| 10_tracing | PASS (7 spans: 3 model with tokens, 4 tool) | 5.1s |
| 11_harness | PASS (tool guardrails gate and trim; high-severity write refused; research sub-agent via as_tool; stop hook ran) | 7.0s to 9.2s |
