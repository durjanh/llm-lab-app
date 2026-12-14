"""Settings for every SDK example: the lab's .env, Azure OpenAI with Entra sign-in (no keys), Claude, and the MCP server."""
from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def _load_dotenv() -> None:
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv()

AZURE_ENDPOINT = os.environ.get("AZURE_OPENAI_ENDPOINT", "").rstrip("/")   # https://<resource>.openai.azure.com
AZURE_DEPLOYMENT = os.environ.get("AZURE_OPENAI_DEPLOYMENTS", "gpt-5.4-mini").split(",")[0].strip()
AZURE_API_VERSION = "2025-04-01-preview"  # for SDKs that use the classic AzureOpenAI client
AZURE_V1_BASE_URL = f"{AZURE_ENDPOINT}/openai/v1/"  # for SDKs that take an OpenAI base URL
AZURE_SCOPE = "https://cognitiveservices.azure.com/.default"
CLAUDE_MODEL = os.environ.get("CLAUDE_MODEL", "claude-opus-5-5")

# SDK_MODEL=local runs the examples on an open model on this machine (Docker Model Runner, tools/local-model.sh)
# instead of Azure OpenAI and Claude: free, slower, and a small model may fail a check a hosted one passes. Each
# framework's model helper reads these; the embeddings for task 9 use the local embedding model too.
# The model is the one the lab already uses (LLM_LAB_LOCAL_MODEL), so a run does not load a second large model
# beside it; two at once can run the machine out of memory ("Compute error").
LOCAL_MODEL = os.environ.get("SDK_LOCAL_MODEL") or os.environ.get("LLM_LAB_LOCAL_MODEL") or "ai/qwen3.5:9b-q4_K_XL"
LOCAL_EMBED_MODEL = os.environ.get("SDK_LOCAL_EMBED_MODEL", "ai/nomic-embed-text-v1.5")
LOCAL_OPENAI_URL = os.environ.get("LLM_LAB_LOCAL_OPENAI_URL", "http://localhost:12434/engines/v1").rstrip("/")
LOCAL_ANTHROPIC_URL = os.environ.get("LLM_LAB_LOCAL_URL", "http://localhost:12434/anthropic").rstrip("/")
LOCAL_KEY = "local"  # the local server needs no key, but the clients insist on one
# The local model as an OpenAI-compatible client takes it; helpers whose SDK names these differently use the parts.
LOCAL_OPENAI = {"model": LOCAL_MODEL, "base_url": LOCAL_OPENAI_URL, "api_key": LOCAL_KEY}
FALLBACK_CLAUDE_MODEL = "claude-haiku-5-5"  # the cheapest hosted Claude, for when the local server is not there


def local_server_up(url: str = LOCAL_OPENAI_URL) -> bool:
    """Whether the local model server answers; a quick look at its model list, not a model call."""
    import urllib.request

    try:
        with urllib.request.urlopen(f"{url}/models", timeout=3) as response:
            return response.status == 200
    except Exception:  # refused, timed out, an odd reply or a malformed URL: no usable server
        return False


LOCAL = os.environ.get("SDK_MODEL", "").strip().lower() == "local"
CHECKED = os.environ.get("SDK_LOCAL_UP") == "1"  # run_all.py has just looked, so each script need not look again
if LOCAL and not CHECKED and not local_server_up():
    # Asked for the local model, but no server: run on the cheapest hosted model instead, and say so.
    print(f"SDK_MODEL=local, but no local model server at {LOCAL_OPENAI_URL} (start it with tools/local-model.sh): "
          f"using the hosted models, with {FALLBACK_CLAUDE_MODEL} for Claude.", file=sys.stderr)
    LOCAL = False
    CLAUDE_MODEL = FALLBACK_CLAUDE_MODEL
if LOCAL:
    CLAUDE_MODEL = LOCAL_MODEL  # the Claude folder sends its requests to the local server's Anthropic-compatible API

# The MCP server from examples/mcp, started with the lab's own Python (it needs the MCP SDK 2.x),
# whatever Python the SDK example itself runs on.
MCP_COMMAND = [str(ROOT / ".venv" / "bin" / "python"), str(ROOT / "examples" / "mcp" / "server.py")]


def azure_token_provider():
    """A callable that returns a fresh Entra token for Azure OpenAI (run `az login` first)."""
    from azure.identity import DefaultAzureCredential, get_bearer_token_provider

    return get_bearer_token_provider(DefaultAzureCredential(), AZURE_SCOPE)


def azure_token() -> str:
    """One Entra token, for SDKs that only take a static key or token (valid for about an hour)."""
    return azure_token_provider()()


def check_ready() -> None:
    if LOCAL:
        return
    if not AZURE_ENDPOINT:
        sys.exit("Set AZURE_OPENAI_ENDPOINT in the lab's .env and run `az login`.")
