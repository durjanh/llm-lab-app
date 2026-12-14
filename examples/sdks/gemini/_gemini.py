"""What both Gemini examples share: the API-key check (a SKIP line and exit 0 without one) and the client."""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from google import genai  # noqa: E402

from shared import config  # noqa: E402,F401  (loads the lab's .env, in case GEMINI_API_KEY is set there)

MODEL = os.environ.get("GEMINI_MODEL", "gemini-3.8-flash")  # the id the SDK's own docs use for the current Flash model


def client(task: str) -> genai.Client:
    """A Gemini Developer API client; exits 0 with a SKIP line when there is no GEMINI_API_KEY."""
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        print(f"SKIP {task}: set GEMINI_API_KEY (a free key from https://aistudio.google.com/apikey)")
        sys.exit(0)
    return genai.Client(api_key=key)
