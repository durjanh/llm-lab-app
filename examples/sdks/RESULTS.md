# Results

Last run on 2026-12-10 with `run_all.py`, on the hosted models (task 4 with `--auto-approve`). It replaces only the results it ran, so others keep their earlier dates. SKIP means the SDK needs an account this machine lacks.

| SDK | 00_hello | 01_structured | 02_tools | 03_mcp | 04_agent | 05_multi_agent | 06_streaming | 07_memory | 08_workflow | 09_rag | 10_tracing | 11_harness |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| openai | — | PASS 3s | PASS 8s | PASS 7s | PASS 8s | PASS 3s | — | — | — | — | — | — |
| openai-agents | PASS 3s | PASS 3s | PASS 7s | PASS 7s | PASS 7s | PASS 5s | PASS 5s | PASS 10s | PASS 5s | PASS 4s | PASS 6s | PASS 16s |
| claude | PASS 4s | PASS 3s | PASS 6s | PASS 8s | PASS 9s | PASS 12s | PASS 8s | PASS 17s | PASS 9s | PASS 10s | PASS 6s | PASS 14s |
| agent-framework | PASS 3s | PASS 2s | PASS 5s | PASS 6s | PASS 7s | PASS 6s | PASS 7s | PASS 10s | PASS 4s | PASS 3s | PASS 5s | PASS 13s |
| semantic-kernel | — | PASS 4s | PASS 5s | PASS 7s | PASS 7s | PASS 6s | — | — | — | — | — | — |
| autogen | — | PASS 2s | PASS 6s | PASS 7s | PASS 7s | PASS 4s | — | — | — | — | — | — |
| langchain | — | PASS 3s | PASS 5s | PASS 6s | FAIL 11s | PASS 10s | — | — | — | — | — | — |
| langgraph | PASS 2s | PASS 3s | PASS 5s | PASS 8s | PASS 8s | PASS 6s | PASS 6s | PASS 10s | PASS 4s | PASS 6s | PASS 9s | PASS 11s |
| crewai | PASS 4s | PASS 3s | PASS 6s | PASS 8s | PASS 7s | PASS 6s | PASS 6s | PASS 13s | PASS 6s | PASS 5s | PASS 7s | PASS 11s |
| strands | — | PASS 2s | PASS 5s | PASS 5s | PASS 7s | PASS 8s | — | — | — | — | — | — |
| pydantic-ai | — | PASS 3s | PASS 6s | PASS 6s | PASS 10s | PASS 8s | — | — | — | — | — | — |
| agno | — | PASS 4s | PASS 4s | PASS 7s | PASS 6s | PASS 8s | — | — | — | — | — | — |
| camel | — | PASS 17s | PASS 8s | PASS 14s | PASS 8s | PASS 21s | — | — | — | — | — | — |
| llamaindex | — | PASS 5s | PASS 6s | PASS 16s | PASS 18s | PASS 8s | — | — | — | — | — | — |
| google-adk | PASS 6s | PASS 5s | PASS 7s | PASS 7s | PASS 8s | PASS 9s | PASS 7s | PASS 7s | PASS 6s | PASS 7s | PASS 7s | PASS 14s |
| gemini | SKIP 0s | — | SKIP 0s | — | — | — | — | — | — | — | — | — |
| bedrock-agents | SKIP 0s | SKIP 0s | SKIP 0s | SKIP 1s | SKIP 0s | SKIP 0s | SKIP 0s | SKIP 0s | SKIP 0s | SKIP 0s | SKIP 0s | SKIP 0s |
| codex | SKIP 0s | — | — | — | SKIP 0s | — | — | — | — | — | — | — |
