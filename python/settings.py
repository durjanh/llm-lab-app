"""Every environment variable the lab reads, in one place: the lesson scripts and the backend both use this.

Importing it loads the project's .env file. Code elsewhere asks EnvSettings for a value instead of
reading os.environ, so this file is the full list of what can be configured.
"""
from __future__ import annotations

import math
import os
import sys
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent


def load_dotenv() -> None:
    """Read KEY=VALUE lines from a .env file in the project root or this folder.

    Variables already set in the environment win, so a key exported in your
    shell overrides the file. The file is listed in .gitignore; never commit it.
    """
    for path in (HERE.parent / ".env", HERE / ".env"):
        if not path.is_file():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


@dataclass(frozen=True)
class EnvSettings:
    """What the environment and .env say. ANTHROPIC_API_KEY is not here: the SDK reads it itself."""
    model: str = "claude-haiku-5-5"  # LLM_LAB_MODEL: the scripts' and the backend's default Claude model
    # LLM_LAB_LOCAL_MODEL: an open model on this machine (Docker Model Runner, or Ollama). When set, it is the default
    # wherever the work needs nothing only Claude has; LLM_LAB_MODEL stays the default for the rest.
    local_model: str = ""
    # LLM_LAB_LOCAL_URL: the local server's Anthropic-compatible API, and LLM_LAB_LOCAL_OPENAI_URL its OpenAI-compatible
    # one (used for replies that must match a JSON schema). The defaults are Docker Model Runner's on port 12434.
    local_url: str = "http://localhost:12434/anthropic"
    local_openai_url: str = "http://localhost:12434/engines/v1"
    # LLM_LAB_LOCAL_CONTEXT: the context the local model runs with (tools/local-model.sh sets it on the server). Long
    # agent runs keep their conversation inside it by shortening older steps (sandbox_skills.fit_context).
    local_context: int = 102400
    # LLM_LAB_LOCAL_EMBED_MODEL: an open embedding model on the same local server (tools/local-model.sh --embed pulls
    # ai/nomic-embed-text-v1.5). When set, the embeddings page offers it beside the model that runs in the browser.
    local_embed_model: str = ""
    # LLM_LAB_CORE_MODEL: a small open model on the same local server, the "cognitive core" of /cognitive-core: about
    # 1B parameters that reasons and uses tools while the knowledge stays outside it (tools/local-model.sh --core pulls
    # it). Empty switches the small model's half of that page off.
    core_model: str = "ai/qwen3.5:0.8b-q4_K_XL"
    # LLM_LAB_MEDICAL_MODEL: an open model trained on medical images (Google's MedGemma 4B), on the same local server,
    # offered by /scan-explainer beside the lab's models (tools/local-model.sh --medical pulls it). Empty: not offered.
    medical_model: str = "ai/medgemma:4b"
    # LLM_LAB_PGVECTOR_URL: PostgreSQL with pgvector, for the vector database page. The default is the one
    # tools/vector-db.sh starts in Docker on this machine. Azure Database for PostgreSQL works too.
    pgvector_url: str = "postgresql://lab:lab@127.0.0.1:5433/vectors"
    # LLM_LAB_GENIE_CACHE_S: how long /genie serves the same question from the database, in seconds, while its data has
    # not changed. 0 asks the model every time.
    genie_cache_s: int = 3600
    # LLM_LAB_GENIE_AT_ONCE: how many questions /genie answers at the same time; the rest wait in line.
    genie_at_once: int = 8
    # LLM_LAB_RATE_LIMIT_FALLBACK: the model that answers when a model is rate limited or overloaded (429 or 529)
    # after the SDK's own retries. auto: a GPT deployment for Claude (or the local model when there is no GPT), and
    # Claude for GPT. none: no fallback. Or a model id.
    rate_limit_fallback: str = "auto"
    # LLM_LAB_FAILOVER: on (the default) sends every page's model call that fails with 429, 529, 5xx or a timeout to
    # the next model in the failover catalog (/model-failover's list), with circuit breakers shared by the whole lab.
    # off: each call goes only to the model asked for (the one-step fallback above still applies).
    failover: bool = True
    # The backend. `python -m backend` sets the first two from its --port and --budget flags.
    port: int = 8000  # LLM_LAB_PORT
    budget_usd: float = 2.0  # LLM_LAB_BUDGET
    dev_port: int = 5173  # LLM_LAB_DEV_PORT: the Vite dev server, allowed to call the API
    chrome_path: str = ""  # LLM_LAB_CHROME: Chrome for the site builder's screenshots, if not in a usual place
    # LLM_LAB_SANDBOX: how the coding agent's auto mode contains its commands. auto picks sandbox-exec on macOS and
    # bubblewrap on Linux; docker sends commands to the sandbox image running in Docker on this machine
    # (tools/sandbox.sh); sessions sends them to the sandbox in Azure Container Apps; container says each session
    # already runs in its own disposable container; none turns it off.
    coding_sandbox: str = "auto"
    docker_sandbox_url: str = "http://127.0.0.1:8099"  # LLM_LAB_DOCKER_SANDBOX_URL: the local container, for docker
    coding_sessions_endpoint: str = ""  # LLM_LAB_SESSIONS_ENDPOINT: the sandbox, for LLM_LAB_SANDBOX=sessions
    # LLM_LAB_SESSIONS_SCOPE: the token scope for it. Empty for a session pool (https://dynamicsessions.io); the
    # sandbox container app's api://<app id>/.default for the Consumption option.
    coding_sessions_scope: str = ""
    # The tutor's voice: a key and region, or a resource ID signed in with your Azure login.
    azure_speech_key: str = field(default="", repr=False)
    azure_speech_region: str = ""
    azure_speech_resource_id: str = ""
    azure_speech_fallback_resource_id: str = ""
    # GPT models and embeddings in Microsoft Foundry, and Azure AI Search. Signed in with your Azure login.
    azure_openai_endpoint: str = ""
    azure_openai_deployments: tuple[str, ...] = ()
    # AZURE_OPENAI_REGION: the Azure region of that resource (swedencentral, say), so the lab can say where a GPT call
    # is processed. Left empty, a GPT deployment is not counted as hosted in the EU.
    azure_openai_region: str = ""
    # AZURE_OPENAI_DEPLOYMENT_TYPE: global (the default, and what azd deploys), datazone or standard. A Global deployment
    # may be processed in any Azure region, so only Data Zone and Standard ones in an EU region count as in the EU.
    azure_openai_deployment_type: str = "global"
    azure_openai_embedding_deployment: str = ""
    pentest_targets: tuple[str, ...] = ()  # hosts the operator owns and may run the web assessment against
    azure_search_endpoint: str = ""
    # A Microsoft Foundry project and its model, for prompt agents such as MedAssist. Signed in with your Azure login.
    foundry_project_endpoint: str = ""
    foundry_model: str = ""
    # Azure Language in Foundry Tools (an AI Services or Language resource), for the review dashboard.
    azure_language_endpoint: str = ""
    azure_media_endpoint: str = ""  # a second AI Services resource where gpt-image-2 and groundedness detection run
    # MedAssist's real texts (examples/medassist/sms.py). MEDASSIST_SMS_ENDPOINT and MEDASSIST_REMINDERS_TABLE are
    # written by azd; MEDASSIST_SMS_TO is yours: the one phone real texts go to, because the patients are invented.
    # Without all three, texts stay rows in the practice database, as before.
    medassist_sms_endpoint: str = ""
    medassist_sms_sender: str = "Durjan Lab"  # a registered alphanumeric sender ID: letters, digits, spaces, 11 at most
    medassist_sms_to: str = ""
    medassist_reminders_table: str = ""
    # The hotel booking agent's confirmations (examples/hotel/). They are always kept in its outbox; they are sent for
    # real only when you say where to, because the guests are invented: HOTEL_SMS_TO is your phone (texts go through
    # the MEDASSIST_SMS_ENDPOINT resource), HOTEL_EMAIL_TO your inbox, and HOTEL_EMAIL_SENDER an address on an email
    # domain connected to that resource (pip install azure-communication-email).
    hotel_sms_to: str = ""
    hotel_email_to: str = ""
    hotel_email_sender: str = ""
    # OpenTelemetry (/tracing): the service's name in every trace, and where to send them. The connection string says
    # which Application Insights resource; the export signs in with your Azure login, not the key inside it.
    otel_service_name: str = "llm-lab-backend"
    applicationinsights_connection_string: str = ""
    # Aftercare's real phone call (backend/app/services/aftercare_phone.py), through the same Communication Services
    # resource: AFTERCARE_CALLER_ID is a number you bought in it, AFTERCARE_CALL_TO your own phone, and
    # AFTERCARE_CALLBACK_URL the public address of your backend (a dev tunnel) where the call's events arrive.
    aftercare_caller_id: str = ""
    aftercare_call_to: str = ""
    aftercare_callback_url: str = ""
    aftercare_speech_endpoint: str = ""  # AFTERCARE_SPEECH_ENDPOINT, else AZURE_LANGUAGE_ENDPOINT: the AI Services
    # The practice's phone line (backend/app/services/medassist_phone.py): your phone is answered as this invented
    # patient, and Event Grid's incoming calls must carry MEDASSIST_PHONE_TOKEN (setup-phone-line.sh makes one).
    medassist_phone_patient: str = "P002"
    medassist_phone_token: str = ""
    # MEDASSIST_PHONE_LANGUAGE: the language your phone is answered in, and the test patient's texts are written in
    # (python/translator.py's codes: pl, ur, pa, ar...). Empty: the patient's preference in the record.
    medassist_phone_language: str = ""
    azure_ai_resource_id: str = ""  # ARM ids, for reading deployments, quotas, metrics and security settings
    azure_media_resource_id: str = ""
    # AZURE_PERSONAL_VOICE_RESOURCE_ID and AZURE_PERSONAL_VOICE_REGION: a Speech or AI Services resource in a region that
    # offers Azure personal voice (not uksouth), for the tutor's people who speak in their own cloned voice. Personal
    # voice is limited access: Microsoft must approve the resource first (https://aka.ms/customneural).
    azure_personal_voice_resource_id: str = ""
    azure_personal_voice_region: str = "swedencentral"
    # The model failover lab keeps every conversation in its own store (backend/app/services/conversation_store.py).
    # MODEL_FAILOVER_STORAGE_ACCOUNT: an Azure Storage account name (Blob and Table, signed in with your Azure login),
    # or MODEL_FAILOVER_BLOB_ENDPOINT and MODEL_FAILOVER_TABLE_ENDPOINT for the two addresses. Or, for a local test,
    # MODEL_FAILOVER_STORAGE_CONNECTION_STRING set to Azurite's published development string (devstoreaccount1, or
    # UseDevelopmentStorage=true); any other connection string is refused. With none of them, the history is files.
    model_failover_storage_account: str = ""
    model_failover_blob_endpoint: str = ""
    model_failover_table_endpoint: str = ""
    model_failover_storage_connection_string: str = field(default="", repr=False)
    # Compaction of a long conversation in that lab. COMPACT_AT: compact once the history reaches this fraction of the
    # current model's context window (0.2 to 0.95), so a switch to a smaller window triggers it too. COMPACT_MAX_TOKENS:
    # an absolute ceiling whatever the window (4000 or more); whichever is reached first counts. KEEP_RECENT: how many
    # of the latest turns stay word for word (1 to 20). COMPACT_MODEL: an optional override of the model that writes the
    # summary; empty (the default) uses the catalog's compact_model. It goes through the router so it can fail over. A
    # conversation can override the first three on the page.
    model_failover_compact_at: float = 0.7
    model_failover_compact_max_tokens: int = 60000
    model_failover_keep_recent: int = 4
    model_failover_compact_model: str = ""
    # The rest of that lab's limits. MAX_TOKENS: the longest reply a model may write in one call (256 to 8192).
    # SUMMARY_MAX_TOKENS: the longest summary (200 to 4000). MAX_ITERATIONS: model calls in one turn before it stops, a
    # safety stop (1 to 20). The router: COOLDOWN_S is how long a failed model is left alone at least (1 to 600 s), and
    # MAX_COOLDOWN_S the most, however long the server asks for (up to 3600 s). SHORT_RETRY_S: a 429 that asks for this
    # many seconds or fewer is retried on the same model instead of switching (0 to 30; 0 always switches).
    model_failover_max_tokens: int = 1024
    model_failover_summary_max_tokens: int = 700
    model_failover_max_iterations: int = 6
    model_failover_cooldown_s: float = 30.0
    model_failover_max_cooldown_s: float = 300.0
    model_failover_short_retry_s: float = 2.0
    # Which models that lab uses, and their order (backend/app/services/model_catalog.py). MODEL_FAILOVER_CATALOG: "file"
    # (default; config/model-failover.json, or MODEL_FAILOVER_CATALOG_PATH) or "table" (Azure Table Storage, in the same
    # account as the history, signed in with your Azure login). CATALOG_TTL_S: how long a table read is cached, so a change
    # made by another instance applies within that time (the file is checked every second).
    model_failover_catalog: str = "file"
    model_failover_catalog_path: str = "config/model-failover.json"
    model_failover_catalog_ttl_s: float = 30.0
    # The voice agent lab (/voice-agent). END_SILENCE_MS: how long the speaker must be quiet before a finished-sounding
    # turn ends (a turn that sounds unfinished waits longer). EAGER_THRESHOLD: how finished a sentence must sound (0.3 to
    # 0.95) before the reply starts speculatively, ahead of the end of the turn. EXPRESSIVENESS: 0 (off) to 3 (strong).
    # LOCAL_TTS_PORT: where the local open voice (examples/voice-agent/server.py) listens on this machine.
    voice_agent_end_silence_ms: int = 700
    voice_agent_eager_threshold: float = 0.6
    voice_agent_voice: str = "en-GB-SoniaNeural"
    voice_agent_expressiveness: int = 2
    voice_agent_local_tts_port: int = 8098
    voice_agent_max_conversations: int = 20
    # The assistant page (/assistant). RUN_BUDGET_USD: what one turn may spend, its sub-agents included (the page can
    # change it per message). MAX_PARALLEL_AGENTS: sub-agents running at once. RUN_TIME_LIMIT_S: the wall-clock ceiling
    # of one turn. COMPACT_AT_TOKENS: a chat is summarised before a model call above this (or 70% of the model's window).
    assistant_run_budget_usd: float = 1.0
    assistant_max_parallel_agents: int = 4
    assistant_run_time_limit_s: int = 1800
    assistant_compact_at_tokens: int = 80000
    # The software factory (/software-factory): what one change may spend, how long it may take, and how long it
    # waits for a person's decision before treating silence as a no.
    software_factory_change_budget_usd: float = 0.5
    software_factory_time_limit_s: int = 900
    software_factory_decision_timeout_s: int = 900

    @classmethod
    def from_env(cls, env: Mapping[str, str] = os.environ) -> "EnvSettings":
        get = env.get

        def switch(name: str, default: bool) -> bool:
            """on or off (also true/false, yes/no, 1/0). Anything else is reported and the default used, so a typo
            such as "disabled" does not leave it silently on."""
            raw = (get(name) or "").strip().lower()
            if not raw:
                return default
            if raw in ("on", "true", "yes", "1", "enabled"):
                return True
            if raw in ("off", "false", "no", "0", "disabled"):
                return False
            print(f"settings: {name}={raw!r} is not on or off; using {'on' if default else 'off'}.", file=sys.stderr)
            return default

        def num(name: str, default: float, low: float | None = None, high: float | None = None) -> Any:
            """A number in its range. A value that is not one (a typo such as 30s) is reported and the default used,
            so one bad line in .env does not stop every script and the backend."""
            raw = (get(name) or "").strip()
            value = default
            if raw:
                try:
                    value = type(default)(raw)
                    if not math.isfinite(value):
                        raise ValueError(raw)
                except ValueError:
                    print(f"settings: {name}={raw!r} is not a {'whole ' if isinstance(default, int) else ''}number; "
                          f"using {default}.", file=sys.stderr)
                    value = default
            if low is not None:
                value = max(type(default)(low), value)
            return min(type(default)(high), value) if high is not None else value

        return cls(
            model=get("LLM_LAB_MODEL") or cls.model,
            local_model=get("LLM_LAB_LOCAL_MODEL", "").strip(),
            local_url=(get("LLM_LAB_LOCAL_URL") or cls.local_url).rstrip("/"),
            local_openai_url=(get("LLM_LAB_LOCAL_OPENAI_URL") or cls.local_openai_url).rstrip("/"),
            rate_limit_fallback=(get("LLM_LAB_RATE_LIMIT_FALLBACK") or cls.rate_limit_fallback).strip(),
            failover=switch("LLM_LAB_FAILOVER", cls.failover),
            local_context=num("LLM_LAB_LOCAL_CONTEXT", cls.local_context, 1024),
            local_embed_model=get("LLM_LAB_LOCAL_EMBED_MODEL", "").strip(),
            core_model=get("LLM_LAB_CORE_MODEL", cls.core_model).strip(),
            medical_model=get("LLM_LAB_MEDICAL_MODEL", cls.medical_model).strip(),
            pgvector_url=(get("LLM_LAB_PGVECTOR_URL") or cls.pgvector_url).strip(),
            genie_cache_s=num("LLM_LAB_GENIE_CACHE_S", cls.genie_cache_s, 0, 86400),
            genie_at_once=num("LLM_LAB_GENIE_AT_ONCE", cls.genie_at_once, 1, 100),
            port=num("LLM_LAB_PORT", cls.port, 1, 65535),
            budget_usd=num("LLM_LAB_BUDGET", cls.budget_usd, 0.0),
            dev_port=num("LLM_LAB_DEV_PORT", cls.dev_port, 1, 65535),
            chrome_path=get("LLM_LAB_CHROME", ""),
            coding_sandbox=(get("LLM_LAB_SANDBOX") or cls.coding_sandbox).strip().lower(),
            coding_sessions_endpoint=get("LLM_LAB_SESSIONS_ENDPOINT", "").rstrip("/"),
            docker_sandbox_url=(get("LLM_LAB_DOCKER_SANDBOX_URL") or cls.docker_sandbox_url).rstrip("/"),
            coding_sessions_scope=get("LLM_LAB_SESSIONS_SCOPE", ""),
            azure_speech_key=get("AZURE_SPEECH_KEY", ""),
            azure_speech_region=get("AZURE_SPEECH_REGION", ""),
            azure_speech_resource_id=get("AZURE_SPEECH_RESOURCE_ID", ""),
            azure_speech_fallback_resource_id=get("AZURE_SPEECH_FALLBACK_RESOURCE_ID", ""),
            azure_openai_endpoint=get("AZURE_OPENAI_ENDPOINT", ""),
            azure_openai_deployments=tuple(d.strip() for d in get("AZURE_OPENAI_DEPLOYMENTS", "").split(",") if d.strip()),
            azure_openai_region=get("AZURE_OPENAI_REGION", "").strip().lower(),
            azure_openai_deployment_type=get("AZURE_OPENAI_DEPLOYMENT_TYPE", "global").strip().lower() or "global",
            pentest_targets=tuple(h.strip().lower() for h in get("LLM_LAB_PENTEST_TARGETS", "").split(",") if h.strip()),
            azure_openai_embedding_deployment=get("AZURE_OPENAI_EMBEDDING_DEPLOYMENT", ""),
            azure_search_endpoint=get("AZURE_SEARCH_ENDPOINT", ""),
            foundry_project_endpoint=get("FOUNDRY_PROJECT_ENDPOINT", ""),
            foundry_model=get("FOUNDRY_MODEL", ""),
            azure_language_endpoint=get("AZURE_LANGUAGE_ENDPOINT", ""),
            azure_media_endpoint=get("AZURE_MEDIA_ENDPOINT", ""),
            medassist_sms_endpoint=get("MEDASSIST_SMS_ENDPOINT", "").rstrip("/"),
            medassist_sms_sender=get("MEDASSIST_SMS_SENDER") or cls.medassist_sms_sender,
            medassist_sms_to=get("MEDASSIST_SMS_TO", "").strip(),
            medassist_reminders_table=get("MEDASSIST_REMINDERS_TABLE", "").rstrip("/"),
            hotel_sms_to=get("HOTEL_SMS_TO", "").strip(),
            hotel_email_to=get("HOTEL_EMAIL_TO", "").strip(),
            hotel_email_sender=get("HOTEL_EMAIL_SENDER", "").strip(),
            otel_service_name=get("OTEL_SERVICE_NAME", "").strip() or cls.otel_service_name,
            applicationinsights_connection_string=get("APPLICATIONINSIGHTS_CONNECTION_STRING", "").strip(),
            aftercare_caller_id=get("AFTERCARE_CALLER_ID", "").strip(),
            medassist_phone_patient=get("MEDASSIST_PHONE_PATIENT") or cls.medassist_phone_patient,
            medassist_phone_token=get("MEDASSIST_PHONE_TOKEN", "").strip(),
            medassist_phone_language=get("MEDASSIST_PHONE_LANGUAGE", "").strip(),
            aftercare_call_to=get("AFTERCARE_CALL_TO", "").strip(),
            aftercare_callback_url=get("AFTERCARE_CALLBACK_URL", "").rstrip("/"),
            aftercare_speech_endpoint=(get("AFTERCARE_SPEECH_ENDPOINT") or get("AZURE_LANGUAGE_ENDPOINT", "")).rstrip("/"),
            azure_ai_resource_id=get("AZURE_AI_RESOURCE_ID", ""),
            azure_media_resource_id=get("AZURE_MEDIA_RESOURCE_ID", ""),
            azure_personal_voice_resource_id=get("AZURE_PERSONAL_VOICE_RESOURCE_ID", "").strip(),
            azure_personal_voice_region=(get("AZURE_PERSONAL_VOICE_REGION") or cls.azure_personal_voice_region).strip().lower(),
            model_failover_storage_account=get("MODEL_FAILOVER_STORAGE_ACCOUNT", "").strip(),
            model_failover_blob_endpoint=get("MODEL_FAILOVER_BLOB_ENDPOINT", "").strip().rstrip("/"),
            model_failover_table_endpoint=get("MODEL_FAILOVER_TABLE_ENDPOINT", "").strip().rstrip("/"),
            model_failover_storage_connection_string=get("MODEL_FAILOVER_STORAGE_CONNECTION_STRING", "").strip(),
            model_failover_compact_at=num("MODEL_FAILOVER_COMPACT_AT", cls.model_failover_compact_at, 0.2, 0.95),
            model_failover_compact_max_tokens=num("MODEL_FAILOVER_COMPACT_MAX_TOKENS", cls.model_failover_compact_max_tokens, 4000),
            model_failover_keep_recent=num("MODEL_FAILOVER_KEEP_RECENT", cls.model_failover_keep_recent, 1, 20),
            model_failover_compact_model=get("MODEL_FAILOVER_COMPACT_MODEL", "").strip(),
            model_failover_max_tokens=num("MODEL_FAILOVER_MAX_TOKENS", cls.model_failover_max_tokens, 256, 8192),
            model_failover_summary_max_tokens=num("MODEL_FAILOVER_SUMMARY_MAX_TOKENS", cls.model_failover_summary_max_tokens, 200, 4000),
            model_failover_max_iterations=num("MODEL_FAILOVER_MAX_ITERATIONS", cls.model_failover_max_iterations, 1, 20),
            model_failover_cooldown_s=num("MODEL_FAILOVER_COOLDOWN_S", cls.model_failover_cooldown_s, 1, 600),
            model_failover_max_cooldown_s=num("MODEL_FAILOVER_MAX_COOLDOWN_S", cls.model_failover_max_cooldown_s, 1, 3600),
            model_failover_short_retry_s=num("MODEL_FAILOVER_SHORT_RETRY_S", cls.model_failover_short_retry_s, 0, 30),
            model_failover_catalog="table" if get("MODEL_FAILOVER_CATALOG", "").strip().lower() == "table" else "file",
            model_failover_catalog_path=(get("MODEL_FAILOVER_CATALOG_PATH") or cls.model_failover_catalog_path).strip(),
            model_failover_catalog_ttl_s=num("MODEL_FAILOVER_CATALOG_TTL_S", cls.model_failover_catalog_ttl_s, 1, 3600),
            voice_agent_end_silence_ms=num("VOICE_AGENT_END_SILENCE_MS", cls.voice_agent_end_silence_ms, 200, 3000),
            voice_agent_eager_threshold=num("VOICE_AGENT_EAGER_THRESHOLD", cls.voice_agent_eager_threshold, 0.3, 0.95),
            voice_agent_voice=(get("VOICE_AGENT_VOICE") or cls.voice_agent_voice).strip(),
            voice_agent_expressiveness=num("VOICE_AGENT_EXPRESSIVENESS", cls.voice_agent_expressiveness, 0, 3),
            voice_agent_local_tts_port=num("VOICE_AGENT_LOCAL_TTS_PORT", cls.voice_agent_local_tts_port, 1024, 65535),
            voice_agent_max_conversations=num("VOICE_AGENT_MAX_CONVERSATIONS", cls.voice_agent_max_conversations, 1, 100),
            assistant_run_budget_usd=num("ASSISTANT_RUN_BUDGET_USD", cls.assistant_run_budget_usd, 0.05, 20),
            assistant_max_parallel_agents=num("ASSISTANT_MAX_PARALLEL_AGENTS", cls.assistant_max_parallel_agents, 1, 8),
            assistant_run_time_limit_s=num("ASSISTANT_RUN_TIME_LIMIT_S", cls.assistant_run_time_limit_s, 60, 7200),
            assistant_compact_at_tokens=num("ASSISTANT_COMPACT_AT_TOKENS", cls.assistant_compact_at_tokens, 4000),
            software_factory_change_budget_usd=num("SOFTWARE_FACTORY_CHANGE_BUDGET_USD",
                                                   cls.software_factory_change_budget_usd, 0.05, 10),
            software_factory_time_limit_s=num("SOFTWARE_FACTORY_TIME_LIMIT_S", cls.software_factory_time_limit_s, 60, 7200),
            software_factory_decision_timeout_s=num("SOFTWARE_FACTORY_DECISION_TIMEOUT_S",
                                                    cls.software_factory_decision_timeout_s, 30, 86400),
        )


load_dotenv()
ENV = EnvSettings.from_env()
