# OpenAI Codex (CLI)
- Package(s) and version: the Codex CLI (`@openai/codex` on npm, or `brew install --cask codex`); no Python package. The scripts use the Python standard library only.
- Status: OpenAI's coding agent. A coding agent, not an agent framework: it reads, edits and runs code in a working directory. Driven here through `codex exec` (non-interactive, `--json` events); there is also a TypeScript SDK.
- **None of this has been run on this machine.** There is no Codex CLI and no OpenAI account here. Every script prints `SKIP <task>: ...` and exits 0 when `codex` is not on PATH. The flags come from OpenAI's non-interactive mode documentation, not from a working run, so check them against `codex exec --help` on first use.
- Model and sign-in: whatever Codex is signed in with (see below). The lab's Azure `gpt-5.4-mini` is not used unless you point Codex at it.

## Sign in
- ChatGPT sign-in: `codex login` (opens a browser; the plan's Codex allowance is used). `codex login --device-auth` for a machine without a browser.
- API key: `CODEX_API_KEY=<key> codex exec ...` for one run, or `printenv OPENAI_API_KEY | codex login --with-api-key`. Billing is per token on the API account.

## Pointing Codex at Azure OpenAI (unverified)
Codex reads `~/.codex/config.toml`. A custom provider uses the Responses API on the Azure v1 endpoint:

```toml
model = "gpt-5.4-mini"            # your deployment name
model_provider = "azure"

[model_providers.azure]
name = "Azure OpenAI"
base_url = "https://<resource>.openai.azure.com/openai/v1"
env_key = "AZURE_OPENAI_API_KEY"  # an API key; Codex has no Entra sign-in of its own
wire_api = "responses"
```

Codex sends `env_key` as a bearer token, so this lab's keyless Entra route needs a token placed in that variable (valid for about an hour, from `az account get-access-token --resource https://cognitiveservices.azure.com`). The deployment must support the Responses API.

## Cheatsheet
| Concept | How in this SDK (short code or API names) |
|---|---|
| One call | `codex exec --json "<prompt>"`: JSON Lines on stdout |
| Events | `thread.started`, `turn.started`, `item.started` / `item.completed` (items: `agent_message` with `text`, `command_execution`, `file_change`, `mcp_tool_call`, `web_search`, `reasoning`), `turn.completed` with `usage` (`input_tokens`, `cached_input_tokens`, `output_tokens`), `turn.failed`, `error` |
| Final answer | the last `item.completed` whose item is an `agent_message`; or `-o <file>` / `--output-last-message` |
| Sandbox | `--sandbox read-only` (default), `workspace-write`, `danger-full-access`; `--full-auto` is no longer supported |
| Approvals | none in `codex exec`: the sandbox is the limit |
| Working directory | `-C <dir>`; `--skip-git-repo-check` outside a git repository; `--ephemeral` keeps no session files |
| Structured output | `--output-schema <file>` takes a JSON schema (unverified here) |
| Tools / MCP | built-in shell and file edits; MCP servers in `config.toml` under `[mcp_servers.<name>]` |
| Tracing | the `--json` stream is the trace; OpenTelemetry export is configured in `config.toml` |
| Deploy | not applicable: it runs where the CLI is installed, e.g. in CI with `CODEX_API_KEY` |

## Gotchas
- `codex exec` runs read-only unless told otherwise, so `00_hello.py` uses `read-only` and `04_agent.py` needs `--sandbox workspace-write` to edit anything.
- Do not trust the agent's "tests pass": `04_agent.py` runs `python -m unittest` itself in the copy and decides PASS or FAIL from that.
- The workspace-write sandbox may block network access, which is fine here (standard library only).
- `--dry-run` prints the exact command (and exits 0 even with Codex installed) so the flags can be read before spending anything.
- OpenAI's old docs URL (developers.openai.com/codex) now redirects to another host; check the current docs for flag changes.

## Results
Not run: both tasks print `SKIP` on this machine, and `--dry-run` prints the command. Task 0 and 4 are the only ones implemented (a coding agent has no use for the framework tasks).
