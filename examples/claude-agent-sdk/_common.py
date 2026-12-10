"""Shared by the Agent SDK scripts: the lab's root folder and the API key lookup."""
from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def api_key() -> str:
    """ANTHROPIC_API_KEY from the environment, or from the lab's .env file."""
    if os.environ.get("ANTHROPIC_API_KEY"):
        return os.environ["ANTHROPIC_API_KEY"]
    env = ROOT / ".env"
    for line in env.read_text().splitlines() if env.exists() else []:
        if line.strip().startswith("ANTHROPIC_API_KEY="):
            return line.split("=", 1)[1].strip().strip("'\"")
    sys.exit("Set ANTHROPIC_API_KEY, or put it in the lab's .env file.")
