"""Server settings. Values that come from the environment are read by python/settings.py (EnvSettings), not here."""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from .shared import GPT_MODELS, LOCAL_MODEL, ROOT, EnvSettings

CLAUDE_MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]
# The local open model, when one is configured (LLM_LAB_LOCAL_MODEL), comes first: it is the default where it can do
# the work. GPT deployments in Azure OpenAI come last, as a choice. Pages that need something only Claude has offer
# CLAUDE_MODELS.
MODELS = ([LOCAL_MODEL] if LOCAL_MODEL else []) + CLAUDE_MODELS + GPT_MODELS
MAX_TOKENS_STREAMING = 32000
MAX_TOKENS_NON_STREAMING = 16000  # the SDK requires streaming for larger values
VITE_DEV_PORT = 5173


@dataclass(frozen=True)
class Settings:
    port: int = 8000
    budget_usd: float = 2.0
    frontend_dist: Path = ROOT / "frontend" / "dist"
    models_dir: Path = ROOT / "models"
    generated_dir: Path = ROOT / "generated"  # media the AI-103 labs make (photos, video); ignored by git
    # Pages may call the API from the backend itself or from the Vite dev server.
    extra_ports: tuple[int, ...] = field(default=(VITE_DEV_PORT,))
    run_budget_usd: float = 0.25  # the most one live agent run may spend, inside budget_usd
    approval_timeout_s: float = 120.0  # a bash command nobody answers is refused
    heartbeat_s: float = 10.0  # live streams send an empty line this often, so a closed page is noticed
    sites_dir: Path = ROOT / "sites"  # the site builder's sites: their files, conversations and screenshots
    chrome_path: str = ""  # Chrome for the site builder's screenshots; empty means look in the usual places
    # The English tutor's voice. Empty means the tutor works in text only.
    azure_speech_key: str = field(default="", repr=False)
    azure_speech_region: str = ""
    # Or, with no key, sign in with your Azure login to this AI Services or Speech resource.
    azure_speech_resource_id: str = ""
    # Used when the first resource refuses, for example once a free tier's monthly allowance is used up.
    azure_speech_fallback_resource_id: str = ""
    # GPT models in Microsoft Foundry, offered beside Claude in the document automation lab. Signed in
    # with your Azure login; empty means Claude only.
    azure_openai_endpoint: str = ""
    azure_openai_deployments: tuple[str, ...] = ()
    azure_openai_region: str = ""  # where GPT calls are processed, for the residency rules and /sovereign-ai
    azure_openai_deployment_type: str = "global"  # global, datazone or standard: whether calls stay in that region
    pentest_targets: tuple[str, ...] = ()  # hosts the operator owns and may run the assessment against
    azure_openai_embedding_deployment: str = ""
    # An open embedding model on the local server (Docker Model Runner), offered on the embeddings page. Empty: off.
    local_embed_model: str = ""
    core_model: str = ""
    medical_model: str = ""
    pgvector_url: str = ""
    genie_cache_s: int = 3600  # how long Genie serves the same question from the database; 0 is off
    genie_at_once: int = 8  # questions Genie answers at the same time; the rest wait in line
    local_openai_url: str = "http://localhost:12434/engines/v1"
    local_url: str = "http://localhost:12434/anthropic"
    # Azure AI Search, for the case-handling lab's policy retrieval. Signed in with your Azure login.
    azure_search_endpoint: str = ""
    casework_dir: Path = ROOT / "casework"  # the case-handling lab's audit log
    # MedAssist: the Foundry prompt agent from examples/medassist, and the dummy practice database it books into
    # (shared with that example's command line). Signed in with your Azure login; empty means the page is offline.
    foundry_project_endpoint: str = ""
    foundry_model: str = ""
    medassist_db: Path = ROOT / "examples" / "medassist" / "data" / "medassist.db"
    # MedAssist's real texts and reminders, through Azure Communication Services; see examples/medassist/sms.py
    medassist_sms_endpoint: str = ""
    medassist_sms_sender: str = ""
    medassist_sms_to: str = ""
    medassist_reminders_table: str = ""
    # Aftercare's real phone call: see services/aftercare_phone.py
    aftercare_caller_id: str = ""
    aftercare_call_to: str = ""
    aftercare_callback_url: str = ""
    aftercare_speech_endpoint: str = ""
    # The practice's phone line: see services/medassist_phone.py
    medassist_phone_patient: str = "P002"
    medassist_phone_token: str = ""
    medassist_phone_language: str = ""
    aftercare_db: Path = ROOT / "examples" / "aftercare" / "data" / "aftercare.db"
    # The hotel booking agent: see services/hotel.py. Its database is runtime data in generated/hotel/.
    hotel_sms_to: str = ""
    hotel_email_to: str = ""
    hotel_email_sender: str = ""
    otel_service_name: str = "llm-lab-backend"
    applicationinsights_connection_string: str = ""
    # Azure Language in Foundry Tools, for the review dashboard. Signed in with your Azure login; empty means offline.
    azure_language_endpoint: str = ""
    azure_media_endpoint: str = ""
    azure_ai_resource_id: str = ""
    azure_media_resource_id: str = ""
    azure_personal_voice_resource_id: str = ""
    azure_personal_voice_region: str = "swedencentral"
    # The model failover lab's own history store: see services/conversation_store.py. Empty: files in generated/.
    model_failover_storage_account: str = ""
    model_failover_blob_endpoint: str = ""
    model_failover_table_endpoint: str = ""
    model_failover_storage_connection_string: str = field(default="", repr=False)
    # Compaction defaults (python/settings.py explains them); each conversation may override the first three.
    model_failover_compact_at: float = 0.7
    model_failover_compact_max_tokens: int = 60000
    model_failover_keep_recent: int = 4
    model_failover_compact_model: str = ""  # an optional override; empty: the catalog's compact_model
    model_failover_max_tokens: int = 1024
    model_failover_summary_max_tokens: int = 700
    model_failover_max_iterations: int = 6
    model_failover_cooldown_s: float = 30.0
    model_failover_max_cooldown_s: float = 300.0
    model_failover_short_retry_s: float = 2.0
    # Where that lab's model list lives: "file" or "table" (python/settings.py explains them).
    model_failover_catalog: str = "file"
    failover: bool = True  # every page's calls fail over across the catalog (LLM_LAB_FAILOVER)
    model_failover_catalog_path: str = "config/model-failover.json"
    model_failover_catalog_ttl_s: float = 30.0
    # Voice agent defaults (python/settings.py explains them); each conversation may change the first four.
    voice_agent_end_silence_ms: int = 700
    voice_agent_eager_threshold: float = 0.6
    voice_agent_voice: str = "en-GB-SoniaNeural"
    voice_agent_expressiveness: int = 2
    voice_agent_local_tts_port: int = 8098
    voice_agent_max_conversations: int = 20
    # The assistant page (python/settings.py explains them).
    assistant_run_budget_usd: float = 1.0
    assistant_max_parallel_agents: int = 4
    assistant_run_time_limit_s: int = 1800
    assistant_compact_at_tokens: int = 80000
    software_factory_change_budget_usd: float = 0.5
    software_factory_time_limit_s: int = 900
    software_factory_decision_timeout_s: int = 900

    @classmethod
    def from_env(cls, env: EnvSettings | None = None) -> "Settings":
        """Settings from the environment and .env. Read afresh, so values `python -m backend` set from its flags count."""
        env = env or EnvSettings.from_env()
        return cls(
            port=env.port,
            budget_usd=env.budget_usd,
            extra_ports=(env.dev_port,),
            chrome_path=env.chrome_path,
            azure_speech_key=env.azure_speech_key,
            azure_speech_region=env.azure_speech_region,
            azure_speech_resource_id=env.azure_speech_resource_id,
            azure_speech_fallback_resource_id=env.azure_speech_fallback_resource_id,
            azure_openai_endpoint=env.azure_openai_endpoint,
            azure_openai_deployments=env.azure_openai_deployments,
            azure_openai_region=env.azure_openai_region,
            azure_openai_deployment_type=env.azure_openai_deployment_type,
            pentest_targets=env.pentest_targets,
            azure_openai_embedding_deployment=env.azure_openai_embedding_deployment,
            local_embed_model=env.local_embed_model,
            core_model=env.core_model,
            medical_model=env.medical_model,
            pgvector_url=env.pgvector_url,
            genie_cache_s=env.genie_cache_s,
            genie_at_once=env.genie_at_once,
            local_openai_url=env.local_openai_url,
            local_url=env.local_url,
            azure_search_endpoint=env.azure_search_endpoint,
            foundry_project_endpoint=env.foundry_project_endpoint,
            foundry_model=env.foundry_model,
            medassist_sms_endpoint=env.medassist_sms_endpoint,
            medassist_sms_sender=env.medassist_sms_sender,
            medassist_sms_to=env.medassist_sms_to,
            medassist_reminders_table=env.medassist_reminders_table,
            hotel_sms_to=env.hotel_sms_to,
            hotel_email_to=env.hotel_email_to,
            hotel_email_sender=env.hotel_email_sender,
            otel_service_name=env.otel_service_name,
            applicationinsights_connection_string=env.applicationinsights_connection_string,
            aftercare_caller_id=env.aftercare_caller_id,
            aftercare_call_to=env.aftercare_call_to,
            aftercare_callback_url=env.aftercare_callback_url,
            aftercare_speech_endpoint=env.aftercare_speech_endpoint,
            medassist_phone_patient=env.medassist_phone_patient,
            medassist_phone_token=env.medassist_phone_token,
            medassist_phone_language=env.medassist_phone_language,
            azure_language_endpoint=env.azure_language_endpoint,
            azure_media_endpoint=env.azure_media_endpoint,
            azure_ai_resource_id=env.azure_ai_resource_id,
            azure_media_resource_id=env.azure_media_resource_id,
            azure_personal_voice_resource_id=env.azure_personal_voice_resource_id,
            azure_personal_voice_region=env.azure_personal_voice_region,
            model_failover_storage_account=env.model_failover_storage_account,
            model_failover_blob_endpoint=env.model_failover_blob_endpoint,
            model_failover_table_endpoint=env.model_failover_table_endpoint,
            model_failover_storage_connection_string=env.model_failover_storage_connection_string,
            model_failover_compact_at=env.model_failover_compact_at,
            model_failover_compact_max_tokens=env.model_failover_compact_max_tokens,
            model_failover_keep_recent=env.model_failover_keep_recent,
            model_failover_compact_model=env.model_failover_compact_model,
            model_failover_max_tokens=env.model_failover_max_tokens,
            model_failover_summary_max_tokens=env.model_failover_summary_max_tokens,
            model_failover_max_iterations=env.model_failover_max_iterations,
            model_failover_cooldown_s=env.model_failover_cooldown_s,
            model_failover_max_cooldown_s=env.model_failover_max_cooldown_s,  # ModelRouter keeps it at least the cooldown
            model_failover_short_retry_s=env.model_failover_short_retry_s,
            model_failover_catalog=env.model_failover_catalog,
            failover=env.failover,
            model_failover_catalog_path=env.model_failover_catalog_path,
            model_failover_catalog_ttl_s=env.model_failover_catalog_ttl_s,
            voice_agent_end_silence_ms=env.voice_agent_end_silence_ms,
            voice_agent_eager_threshold=env.voice_agent_eager_threshold,
            voice_agent_voice=env.voice_agent_voice,
            voice_agent_expressiveness=env.voice_agent_expressiveness,
            voice_agent_local_tts_port=env.voice_agent_local_tts_port,
            voice_agent_max_conversations=env.voice_agent_max_conversations,
            assistant_run_budget_usd=env.assistant_run_budget_usd,
            assistant_max_parallel_agents=env.assistant_max_parallel_agents,
            assistant_run_time_limit_s=env.assistant_run_time_limit_s,
            assistant_compact_at_tokens=env.assistant_compact_at_tokens,
            software_factory_change_budget_usd=env.software_factory_change_budget_usd,
            software_factory_time_limit_s=env.software_factory_time_limit_s,
            software_factory_decision_timeout_s=env.software_factory_decision_timeout_s,
        )

    @property
    def origin(self) -> str:
        """This server's own address, for the headless browser that screenshots the sites."""
        return f"http://127.0.0.1:{self.port}"

    @property
    def allowed_hosts(self) -> set[str]:
        ports = (self.port, *self.extra_ports)
        return {f"{host}:{port}" for host in ("localhost", "127.0.0.1") for port in ports}
