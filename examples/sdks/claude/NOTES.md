# Claude API (Anthropic Python SDK)
- Package(s) and version: `anthropic[mcp]` 2.3.0 (with `mcp` 2.3.0)
- Status: Anthropic's official SDK, actively developed. The tool runner and MCP helpers are beta (`client.beta.messages`).
- Model and sign-in used here: `claude-opus-5-5` at low effort, `ANTHROPIC_API_KEY` from the lab's `.env`, with the server-side refusal fallback (`betas=["server-side-fallback-2026-07-01"]`, `fallbacks="default"`).

## Cheatsheet
| Concept | How in this SDK (short code or API names) |
|---|---|
| Structured output | `client.beta.messages.parse(..., output_format=PydanticModel)` → `message.parsed_output` (non-beta: `client.messages.parse`) |
| Define a tool | `@beta_tool` on a function; the schema comes from the signature and docstring (`Args:` section) |
| Tool loop | the SDK: `client.beta.messages.tool_runner(tools=[...], max_iterations=N)`, then `.until_done()` or iterate it turn by turn. Manual loop: `while stop_reason == "tool_use"` yourself |
| MCP | local server: `anthropic.lib.tools.mcp.async_mcp_tool(tool, mcp_client)` per tool listed by the MCP client; hosted server: the Messages API MCP connector (`mcp_servers=[...]` + `{"type": "mcp_toolset"}`, beta `mcp-client-2025-11-20`), where Anthropic's servers call it |
| Human approval before a tool | no built-in flag: gate inside the tool function (here `as_tool(fn, before=gate)`), and return a "declined" result the model reads |
| Step limit / stop | `max_iterations` on the tool runner; check `stop_reason` (`end_turn`, `tool_use`, `refusal`, `max_tokens`) |
| Multi-agent | none in the API itself: compose calls (orchestrator and workers, by hand). Hosted: Managed Agents (beta, multi-agent workflows); local harness: the Claude Agent SDK (separate package, Claude Code's harness with subagents) |
| Tracing / observability | iterate the runner to see each turn; `usage` on every message; OpenTelemetry spans in the SDK (see the SDK docs) |
| Hello / one call | `client.beta.messages.create(...)`; `message.usage.input_tokens` / `output_tokens` (also `cache_read_input_tokens`) |
| Streaming | `tool_runner(..., stream=True)` yields one stream per turn; iterate its events (`text` has `.text`; `content_block_start` with a `tool_use` block names a call). Without tools: `client.messages.stream(...)` and `.get_final_message()` |
| Memory | no server-side session: keep the `messages` list and send it every turn (append `message.content` and the tool results); a new list is a new conversation. Prompt caching (`cache_control`) makes the growing prefix cheap; compaction or message threads (beta) for very long ones |
| Workflow | plain Python: `asyncio.gather` over `AsyncAnthropic` calls, a loop for review and revise, `messages.parse(output_format=Model)` for the reviewer. No workflow engine in the SDK |
| RAG | pass passages as `{"type": "search_result", "source", "title", "content": [text blocks], "citations": {"enabled": True}}` in the user message (or in a tool result); cited spans come back on text blocks as `search_result_location` (`source`, `cited_text`). Retrieval itself is yours |
| Tracing | no hooks: time each message the tool runner yields (model span, tokens from `message.usage`) and wrap each tool function (tool span). The SDK also emits OpenTelemetry spans |
| Autonomous harness | plain code around `client.beta.messages.create` (`11_harness.py`): before each `tool_use` block run `Limits.check()` and `gate()`; a refused call goes back as `tool_result` with `is_error: true` and the reason; all results of a turn in one user message. Sub-agent = the same loop with a fresh `messages` list. Stop hook = when there is no `tool_use`, check the answer and append a user message to continue |
| Deploy | not verified here. Usually your own service (FastAPI or similar) calling the Messages API with the tool runner inside; the Claude Agent SDK when you want the Claude Code harness on your own infra; Managed Agents (beta) when Anthropic should host the loop and sandbox |
| Azure OpenAI with Entra | n/a. Claude's own sign-in is an API key, `ant auth login` profiles, or Workload Identity Federation. Claude is also on Bedrock, Vertex AI and Microsoft Foundry with their own clients (`AnthropicBedrockMantle`, `AnthropicVertex`, `AnthropicFoundry`) |

## Gotchas found while building this
- The `anthropic` package is now 2.x (the lab's own environment has 1.15); the APIs used here are the same in both.
- `@beta_tool` results must be text or content blocks, not dicts: the shared functions return dicts, so `as_tool` wraps them with `json.dumps` (and `functools.wraps` keeps the signature for the schema).
- Opus 5.5 rejects `thinking: {type: "disabled"}`, and its default effort is `medium`: set `output_config={"effort": ...}` explicitly.
- The MCP helpers accept the MCP SDK 2.x `Client` as well as the 1.x `ClientSession`: they only call `call_tool(name=..., arguments=...)`.
- Not built here: the Claude Agent SDK (needs the Claude Code CLI; a full harness with built-in file and shell tools, hooks, permissions and subagents) and Managed Agents (Anthropic hosts the loop and a sandbox per session). Both are the "harness" end of Anthropic's stack; this folder is the API end.

- Streaming through the runner needs `stream=True`; the tool functions run when you finish reading each turn's stream, so the `-> tool(...)` lines print after the `tool call:` lines.
- In the tool runner, the runner keeps its own copy of the messages. For memory, iterate it and append each message and `runner.generate_tool_call_response()` to your own list (`07_memory.py`); calling that method inside the loop is also how tool spans land after their model span in `10_tracing.py`.
- With `search_result` blocks, citations are optional for the model: the system prompt still has to ask for `[HB-n]` ids in the text, and each of those blocks must have `citations` enabled (all or none).
- Citations in user messages are rejected from API version `2026-10-21`: send only the `citations: {enabled: true}` setting, never cited text blocks.
- The tool runner's hooks cannot refuse a call and return the reason as an error result (`before` in `as_tool` can only return text), so the harness in `11_harness.py` is a hand-written loop. It must send every `tool_result` of a turn in one user message, with `is_error: true` on refusals.
- The stop hook continues by appending the assistant's content and then a user message; check `stop_reason` for `refusal` and `max_tokens` before looking for `tool_use`.

## Results
| Task | Result | Time |
|---|---|---|
| 01_structured | PASS | 3.5s |
| 02_tools | PASS | 5.5s |
| 03_mcp | PASS | 8.0s |
| 04_agent (`--auto-approve`) | PASS: one risk on ENG-107, after one approval | 9.9s |
| 05_multi_agent | PASS | 7.6s |
| 00_hello | PASS | 1.4s |
| 06_streaming | PASS | 4.5s |
| 07_memory | PASS | 7.6s |
| 08_workflow | PASS | 4.5s |
| 09_rag | PASS | 5.8s |
| 10_tracing | PASS | 4.8s |
| 11_harness | PASS: one risk on ENG-107 (medium), the high one refused by the rules and reported, `research` used, stop hook ran once | 14.7s |
