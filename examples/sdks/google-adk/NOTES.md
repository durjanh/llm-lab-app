# Google Agent Development Kit (ADK)
- Package(s) and version: `google-adk` 2.14.1 (with `litellm` 1.109.1, `openai` 3.51.0, `mcp` 2.3.0)
- Status: Google's open-source agent framework, active; 2.x adds a graph `Workflow` and deprecates `SequentialAgent` in its favour.
- Model and sign-in used here: Azure OpenAI `gpt-5.4-mini` through ADK's `LiteLlm` wrapper (`azure/<deployment>`), Entra sign-in with LiteLLM's `azure_ad_token_provider` (`az login`, no key). ADK is built for Gemini; any other provider goes through LiteLLM.

## Cheatsheet
| Concept | How in this SDK (short code or API names) |
|---|---|
| Structured output | `LlmAgent(output_schema=Model)`; the reply is JSON text, validated with `Model.model_validate_json` |
| Define a tool | plain functions in `LlmAgent(tools=[fn])`, wrapped as `FunctionTool`; schema from the signature and docstring |
| Tool loop | the runner: `Runner.run_async(...)` streams events until the final response |
| MCP | `McpToolset(connection_params=StdioConnectionParams(...), tool_filter=[...])` in `tools=[...]`; `await toolset.close()` |
| Human approval before a tool | `FunctionTool(fn, require_confirmation=True)`; the run emits an `adk_request_confirmation` call, and a second `run_async` on the same session sends back a `FunctionResponse` with `{"confirmed": bool}` |
| Step limit / stop | `RunConfig(max_llm_calls=N)` |
| Multi-agent | `SequentialAgent`, `ParallelAgent`, `LoopAgent`, or `LlmAgent(sub_agents=[...])` with transfer; `output_key` plus `{key}` in an instruction passes state |
| Tracing / observability | every event from the runner (function calls, responses); OpenTelemetry built in; a dev UI (`adk web`) |
| Hello / one call | `Runner(agent, app_name, session_service=InMemorySessionService())`, create a session, `run_async(...)`; tokens on `event.usage_metadata` (`prompt_token_count`, `candidates_token_count`) |
| Streaming | `RunConfig(streaming_mode=StreamingMode.SSE)` passed to `run_async`; `event.partial` events carry text pieces, tool calls come in complete non-partial events (`event.get_function_calls()`) |
| Memory | the session: same `session_id` carries on, a new one is empty; `DatabaseSessionService` and `VertexAiSessionService` persist across restarts (not run here) |
| Workflow | `SequentialAgent` of a `BaseAgent` (code step), `ParallelAgent`, and a `LoopAgent`; steps share state through `output_key` and `{key}`; a loop exits on `EventActions(escalate=True)` or `max_iterations`; the graph `Workflow` (`google.adk.workflow`) exists in 2.x but was not used |
| RAG | `before_model_callback(callback_context, llm_request)` calling `llm_request.append_instructions([...])`; or the search function as a tool |
| Tracing | `before/after_model_callback` and `before/after_tool_callback` on the `LlmAgent` (the plugin class `BasePlugin` does the same for a whole runner); OpenTelemetry is built in |
| Autonomous harness | `before_tool_callback` (`limits.check()`, `gate()`; return `{"error": reason}` to skip the tool), `after_tool_callback` (`trim()`), sub-agent as `AgentTool(LlmAgent(name="research", ...))`, `RunConfig(max_llm_calls=N)`, stop hook as a loop in the script sending `stop_note()` on the same session |
| Deploy | `adk web` (dev UI), `adk api_server` (REST), `adk deploy cloud_run`, Vertex AI Agent Engine (`adk deploy agent_engine`): not run here, no Google Cloud project |
| Azure OpenAI with Entra | `LiteLlm(model="azure/<deployment>", api_base=..., api_version=..., azure_ad_token_provider=...)` |

## Gotchas found while building this
- Everything runs through a `Runner` and a session service even for one call, so `_adk.py` has a small `ask()` helper that creates the session and yields events.
- `SequentialAgent` prints a deprecation warning (2.x prefers `Workflow`, which cannot yet be a sub-agent of an `LlmAgent`); this folder keeps `SequentialAgent`.
- The confirmation request arrives as an event whose function call is `adk_request_confirmation`, with the original call in `args["originalFunctionCall"]`.
- ADK loads each agent's final answer as the last event with `is_final_response()`; events from sub-agents are told apart with `event.author`.

- `ParallelAgent`, `LoopAgent` and `SequentialAgent` all print a `DeprecationWarning` in 2.14.1 (use `Workflow`, which cannot yet be an `LlmAgent` sub-agent). Task 8 keeps the agent classes; the graph `Workflow` was not tried.
- A `LoopAgent` has no exit condition of its own: a sub-agent must yield an event with `actions.escalate=True`. Task 8 uses a small `BaseAgent` gate that reads the reviewer's verdict from state. With `output_schema` and `output_key`, the state holds the parsed dict, not text.
- With SSE streaming, tool calls first arrive in partial events with `None` arguments; only non-partial events have them complete. The closing event repeats the full text, so print only partial text.
- Streaming through LiteLLM prints a harmless pydantic "serializer warnings" message about `ResponseAPIUsage` on stderr.
- `before_model_callback` can add passages with `llm_request.append_instructions([...])`; token counts use Gemini's names (`prompt_token_count`) even for Azure OpenAI.
- `_adk.ask()` gained an optional `run_config` argument for streaming.
- A `before_tool_callback` that returns a dict skips the tool and the dict is its result; the callbacks also fire for `AgentTool` itself and for the tools of the agent inside it, so one pair of callbacks gates both levels. `AgentTool` names the tool after the agent (`name="research"`) and uses `description` as its doc; each call runs in a new session.
- An `after_tool_callback` must return a dict to replace the result, so `trim()`'s text is returned as `{"result": text}`. An exception raised in a callback (`LimitReached`) ends the run and reaches the caller.
- The stop hook is a loop in the script (a second `run_async` on the same session), not an `after_agent_callback`.

## Results
Tasks 1 to 5 passed on `gpt-5.4-mini` (see [RESULTS.md](../RESULTS.md)). Tasks 0 and 6 to 11 passed twice each (the figure is the second run, in seconds): 00_hello 3.1, 06_streaming 5.3, 07_memory 7.6, 08_workflow 4.6, 09_rag 4.4, 10_tracing 5.0, 11_harness 10.2 (three runs, all passed). The revise path of task 8 passed once when the reviewer was told to reject a first draft. Deploy options were not run.
