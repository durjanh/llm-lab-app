"""The composition root: the one place that builds the services and wires them together.

Routes ask for a service through FastAPI's Depends (see api/deps.py) and never build one
themselves, so tests can hand in a fake Claude client and nothing else changes.
"""
from __future__ import annotations

import logging

from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .gateways.agent_framework import AgentFramework, FrameworkAgents
from .gateways import hotel_notify
from .gateways.hf_tokenizers import HfTokenizers
from .gateways.agent_workflows import AgentWorkflows, WorkflowRunner
from .gateways.azure_language import AzureLanguage, TextAnalyzer
from .gateways.azure_openai import AzureOpenAI, StructuredModel
from .gateways.azure_search import AzureSearch
from .gateways.azure_speech import AzureSpeech, SpeechTokens
from .gateways.browser import ChromeScreenshotter, Screenshotter
from .gateways.claude import ClaudeGateway
from .gateways.foundry_agent import AgentConversations, AgentTeam, FoundryAgent
from .gateways.foundry_tools import FoundryTools
from .core.lifecycle import Hook
from .gateways.local_embeddings import LocalEmbedder, LocalEmbeddings
from .services.aftercare import AftercareService
from .services.aftercare_phone import AftercarePhone
from .services.code_graph import CodeGraphService
from .services.deals import DealsService
from .services.teammate import TeammateService
from .services.diet import DietService
from .services.hotel import HotelService
from .services.brain import BrainCheckService
from .services.scans import ScanService
from .services.tabular import TabularService
from .services.agent_memory import AgentMemoryService
from .services.lab_failover import FailoverGateway
from .services.memory_stores import MemoryStores
from .services.image_to_3d import ImageTo3DService
from .services.lora import LoraService
from .services.lora_serving import LoraServing
from .services.helpdesk import Helpdesk
from .services.history_compression import HistoryCompression
from .services.kernels import KernelLab
from .services.software_eras import SoftwareEras
from .services.quant_bench import QuantBench
from .services.planning_patterns import PlanningPatternsService
from .services.cognitive_core import CognitiveCoreService
from .services.cowork import CoworkService
from .gateways.core_model import CoreModel
from .services.pentest import PentestService
from .services.red_team import RedTeamService
from .services.vectordb import VectorDbService
from .gateways.pg_pool import Pool
from .gateways.pgvector import PgVector
from .gateways.semantic_cache import PgSemanticCache
from .services.semantic_cache import SemanticCacheService
from .services.songbird import SongbirdService
from .services.fitness import FitnessService
from .services.extraction import ExtractionService
from .services.support_desk import SupportDeskService
from .services.voice_agent import ConvSettings, VoiceAgentService
from .gateways.local_tts import LocalTts
from .services.conversation_store import ConversationStore, store_from_settings
from .services.model_catalog import ModelCatalog, catalog_env, repository_from_settings
from .services.model_failover import Compaction, Limits, ModelFailoverService, TicketDesk
from .services.model_router import ModelRouter
from .services.research_team import ResearchTeamService
from .services.review_passes import ReviewPassesService
from .services.framework_designer import FrameworkDesignerService
from .services.at_work import AtWorkService
from .services.delivery import DeliveryService
from .services.graphrag import GraphRagService
from .gateways.graph_store import PgGraph
from .services.whiteboard import WhiteboardService
from .services.token_counter import TokenCounterService
from .services.medassist_phone import MedAssistPhone
from .services.transcripts import TranscriptArchive
from .shared import DEFAULT_MODEL, ROOT, translator as shared_translator
from .gateways.phone import CallAutomation, PhoneLine
from .services.casework import CaseworkService
from .services.coding import CodingService
from .services.assistant import AssistantService
from .services.software_factory import SoftwareFactoryService
from .services.shop import ShopService
from .services.assistant_store import ChatStore
from .services.assistant_mcp import McpServers
from .services.assistant_router import RoutingLog
from .gateways.remote_mcp import StreamableHttpMcp
from .services.dataagent import DataAgentService
from .services.genie import GenieService
from .services.genie import Space as GenieSpace
from .services.genie_boards import Boards
from .services.genie_cache import GenieCache
from .services.genie_spaces import SPACES as GENIE_SPACES
from .services.genie_db import OWNER_AT_ONCE, GenieDb
from .services.genie_sizes import Sizes as GenieSizes
from .services.genie_store import GenieStore
from .services.decks import DeckChats, DeckService
from .services.documents import DocumentService
from .services.foundryops import FoundryOpsService
from .services.guardrails import GuardrailsService
from .services.translate import TranslateService
from .services.searchlab import SearchLabService
from .services.imagegen import ImageGenService
from .services.understanding import UnderstandingService
from .services.mcp_lab import McpLab
from .services.medassist import MedAssistService
from .shared import medassist_sms
from .services.harness import HarnessService
from .services.messages import MessagesService
from .core.otel import Otel
from .core.telemetry import CallLog, TimedClient
from .services.tracing import TracingLab
from .services.observability import ObservabilityService
from .gateways.azure_speech_rest import AzureSpeechRest
from .services.video_translate import VideoTranslateService
from .services.reviews import ReviewsService
from .services.runs import RunRegistry, RunStreamer
from .services.sites import SiteService, SiteStore
from .services.skills import MadeFiles, SkillsService
from .services.spend import SpendTracker
from .services.status import StatusService
from .services.tutor import TutorService
from .services.tutor_people import TutorPeopleService
from .gateways.personal_voice import AzurePersonalVoice
from .services.storewatch import StoreWatchService
from .services.workflows import WorkflowService
from .settings import MODELS, Settings
from .services.control_layer import ControlLayer, ControlledClient
from .services.control_layer_service import ControlLayerService
from .services.sovereign_ai import SovereignAIService
from .services.honeytokens import Honeytokens, HoneytokenService
from .services.abstention import AbstentionService
from .services.eval_harness import EvalHarnessService
from .services.buddy import BuddyService
from .services.sovereignty import Locator


@dataclass(frozen=True)
class Container:
    settings: Settings
    spend: SpendTracker
    status: StatusService
    messages: MessagesService
    harness: HarnessService
    skills: SkillsService
    workflows: WorkflowService
    storewatch: StoreWatchService
    decks: DeckService
    sites: SiteService
    tutor: TutorService
    tutor_people: TutorPeopleService
    documents: DocumentService
    mcp_lab: McpLab
    casework: CaseworkService
    medassist: MedAssistService
    reviews: ReviewsService
    aftercare: AftercareService
    aftercare_phone: AftercarePhone
    hotel: HotelService
    diet: DietService
    deals: DealsService
    teammate: TeammateService
    code_graph: CodeGraphService
    whiteboard: WhiteboardService
    brain: BrainCheckService
    scans: ScanService
    tabular: TabularService
    lora: LoraService
    lora_serving: LoraServing
    quant_bench: QuantBench
    kernels: KernelLab
    software_eras: SoftwareEras
    otel: Otel
    tracing: TracingLab
    history_compression: HistoryCompression
    helpdesk: Helpdesk
    image_to_3d: ImageTo3DService
    agent_memory: AgentMemoryService
    memory_stores: MemoryStores
    failover: FailoverGateway  # every page's model calls, failing over across the catalog
    planning_patterns: PlanningPatternsService
    cognitive_core: CognitiveCoreService
    pentest: PentestService
    sovereign_ai: SovereignAIService
    honeytokens: HoneytokenService
    abstention: AbstentionService
    eval_harness: EvalHarnessService
    buddy: BuddyService
    red_team: RedTeamService
    token_counter: TokenCounterService
    local_embeddings: LocalEmbedder
    vectordb: VectorDbService
    semantic_cache: SemanticCacheService
    songbird: SongbirdService
    fitness: FitnessService
    extraction: ExtractionService
    support_desk: SupportDeskService
    voice_agent: VoiceAgentService
    model_failover: ModelFailoverService
    research_team: ResearchTeamService
    review_passes: ReviewPassesService
    framework_designer: FrameworkDesignerService
    at_work: AtWorkService
    delivery: DeliveryService
    graphrag: GraphRagService
    medassist_phone: MedAssistPhone
    guardrails: GuardrailsService
    understanding: UnderstandingService
    imagegen: ImageGenService
    searchlab: SearchLabService
    translate: TranslateService
    foundryops: FoundryOpsService
    dataagent: DataAgentService
    genie: GenieService
    coding: CodingService
    assistant: AssistantService
    software_factory: SoftwareFactoryService
    runs: RunRegistry
    observability: ObservabilityService
    video_translate: VideoTranslateService
    # The control layer: usage, cost and access policies for every model call, and the proxy for outside agents.
    control: ControlLayer | None = None
    control_layer: ControlLayerService | None = None
    # The shopping assistant: an invented shop on the pgvector database, with per-shopper row-level security.
    shop: ShopService | None = None
    # Cowork: an agent that works on a folder on this machine, on the assistant's engine, with changes reviewed.
    cowork: CoworkService | None = None

    def lifecycle(self) -> list[Hook]:
        """What starts with the app and stops with it. Deck and harness runs end at once, so their streams close and
        a Ctrl+C stops the server in seconds; the shop's import stops after its batch (it carries on from there next
        time) with its embedding worker; the LoRA lab's endpoint stops serving; voice replies stop paying for model
        and voice calls, and the local voice server lets go of its port; Genie closes its database connections."""
        hooks = [Hook("Runs in progress", stop=self._end_runs)]
        if self.shop is not None:
            hooks.append(Hook("The shop's import and embedding worker", start=self.shop.start, stop=self.shop.shutdown))
        if self.cowork is not None:
            hooks.append(Hook("Cowork's scheduled tasks", start=self.cowork.start_scheduler,
                              stop=self.cowork.stop_scheduler))
        hooks.append(Hook("The fine-tuned model's endpoint", stop=self.lora_serving.shutdown))
        hooks.append(Hook("Voice replies", stop=self.voice_agent.shutdown))
        hooks.append(Hook("Genie's database connections", stop=self.genie.close))
        hooks.append(Hook("Telemetry still to send", stop=self.otel.shutdown))
        return hooks

    def _end_runs(self) -> None:
        if ended := self.runs.end_all():
            logging.getLogger("backend").info("Stopped %d run(s) still in progress.", ended)

    @classmethod
    def build(cls, settings: Settings, client: Any, browser: Screenshotter | None = None,
              speech: SpeechTokens | None = None, gpt: StructuredModel | None = None,
              search: AzureSearch | None = None, foundry: AgentConversations | None = None,
              language: TextAnalyzer | None = None, agents: FrameworkAgents | None = None,
              tools: FoundryTools | None = None, phone: PhoneLine | None = None,
              workflows: WorkflowRunner | None = None,
              history: ConversationStore | None = None, team: AgentTeam | None = None) -> "Container":
        # Every model call is timed by the client wrapper and written to the call log when it is charged.
        calls = CallLog(settings.generated_dir / "observability" / "calls.jsonl")
        # ...and becomes an OpenTelemetry span inside the request that made it (core/otel.py)
        otel = Otel(settings.otel_service_name, settings.applicationinsights_connection_string)
        calls.listeners.append(otel.model_call)
        # Every call is checked against its consumer's policy first; a consumer with no policy is only counted.
        locator = Locator(settings.azure_openai_region, deployment_type=settings.azure_openai_deployment_type)  # where each model runs: residency rules and /sovereign-ai
        control = ControlLayer(settings.generated_dir / "control-layer", lambda: list(MODELS), where=locator)
        direct = ClaudeGateway(TimedClient(ControlledClient(client, control), calls))  # straight to the model asked for
        spend = SpendTracker(settings.budget_usd, calls)
        local_embeddings = LocalEmbeddings(settings.local_embed_model, settings.local_openai_url)
        registry = RunRegistry()
        env = catalog_env(settings)
        failover_models = ModelCatalog(repository_from_settings(settings, env), env)
        # One router for the whole lab: /model-failover and every other page share its circuit breakers.
        router = ModelRouter(source=failover_models.source, cooldown_s=settings.model_failover_cooldown_s,
                             max_cooldown_s=settings.model_failover_max_cooldown_s,
                             short_retry_s=settings.model_failover_short_retry_s)
        claude = FailoverGateway(direct, router, enabled=settings.failover)
        # A reply from a catalog model that PRICES does not list is charged at that model's own catalog price.
        spend.price_of = lambda model: next((p.price for p in router.order() if p.model == model and p.price), None)
        streamer = RunStreamer(registry, settings.heartbeat_s)
        skills = SkillsService(claude, spend, streamer, MadeFiles())
        memory_stores = MemoryStores(settings.generated_dir / "memory-stores")  # shared: the page and the coding agent
        if gpt is None and settings.azure_openai_endpoint and settings.azure_openai_deployments:
            gpt = AzureOpenAI(settings.azure_openai_endpoint, list(settings.azure_openai_deployments),
                              settings.azure_openai_embedding_deployment, calls)
        if foundry is None and settings.foundry_project_endpoint and settings.foundry_model:
            foundry = FoundryAgent(settings.foundry_project_endpoint, settings.foundry_model)
        if team is None and isinstance(foundry, FoundryAgent):  # Buddy's team shares MedAssist's Foundry client
            team = foundry
        if agents is None and settings.foundry_project_endpoint and settings.foundry_model:
            agents = AgentFramework(settings.foundry_project_endpoint, settings.foundry_model)
        if workflows is None and settings.azure_openai_endpoint and settings.azure_openai_deployments:
            workflows = AgentWorkflows(settings.azure_openai_endpoint, settings.azure_openai_deployments[0])
        if search is None and settings.azure_search_endpoint:
            search = AzureSearch(settings.azure_search_endpoint)
        if tools is None and settings.azure_language_endpoint:
            tools = FoundryTools(settings.azure_language_endpoint, settings.azure_media_endpoint,
                                 settings.azure_ai_resource_id, settings.azure_media_resource_id)
        if language is None and settings.azure_language_endpoint:
            language = AzureLanguage(settings.azure_language_endpoint)
        understanding = UnderstandingService(tools, spend, settings.generated_dir / "understanding")
        imagegen = ImageGenService(tools, spend, settings.generated_dir / "images", settings.generated_dir / "understanding")
        archive = TranscriptArchive(settings.generated_dir / "transcripts")  # every conversation, kept
        # Live translation (calls and texts), through the lab's AI Services account; none without it.
        translate = shared_translator.Translator(settings.azure_language_endpoint) if settings.azure_language_endpoint else None
        override = {settings.medassist_phone_patient: settings.medassist_phone_language} \
            if settings.medassist_phone_language else {}
        aftercare = AftercareService(claude, agents, spend, streamer, settings.aftercare_db, archive)
        acs = settings.medassist_sms_endpoint  # one Communication Services resource sends texts and makes calls
        needed = {"AFTERCARE_CALL_TO": settings.aftercare_call_to, "AFTERCARE_CALLER_ID": settings.aftercare_caller_id,
                  "AFTERCARE_CALLBACK_URL": settings.aftercare_callback_url, "MEDASSIST_SMS_ENDPOINT": acs,
                  "AZURE_LANGUAGE_ENDPOINT": settings.aftercare_speech_endpoint}
        missing = [k for k, v in needed.items() if not v] if phone is None else []
        if phone is None and not missing:
            phone = CallAutomation(acs, medassist_sms.e164(settings.aftercare_caller_id), settings.aftercare_speech_endpoint)
        to = medassist_sms.e164(settings.aftercare_call_to) if settings.aftercare_call_to else ""
        medassist = MedAssistService(foundry, spend, settings.medassist_db, medassist_sms.from_settings(
            settings.medassist_sms_endpoint, settings.medassist_sms_sender, settings.medassist_sms_to,
            settings.medassist_reminders_table, translate), archive, override)
        line_missing = missing + ([] if settings.medassist_phone_token else ["MEDASSIST_PHONE_TOKEN"])
        medassist_line = MedAssistPhone(medassist, phone, to, settings.medassist_phone_patient,
                                        settings.aftercare_callback_url, settings.medassist_phone_token,
                                        spoken_date_reader(claude), line_missing, archive, translate,
                                        settings.medassist_phone_language)
        assistant = AssistantService(claude, spend, registry, streamer, ChatStore(settings.generated_dir / "assistant"),
                                     settings, McpServers(settings.generated_dir / "assistant" / "mcp.json",
                                                          StreamableHttpMcp(), {settings.port, *settings.extra_ports}))
        lora = LoraService(settings.generated_dir / "lora", streamer)
        quant_bench = QuantBench(lora, streamer)
        helpdesk = Helpdesk(settings.generated_dir / "helpdesk")
        vectordb = VectorDbService(PgVector(settings.pgvector_url), local_embeddings, claude, spend)
        genie_pool = Pool(settings.pgvector_url, OWNER_AT_ONCE)  # one for every space and the saved answers
        return cls(
            settings=settings,
            spend=spend,
            status=StatusService(claude, spend, gpt.models if gpt else []),
            messages=MessagesService(claude, spend),
            harness=HarnessService(claude, spend, registry, streamer, run_budget_usd=settings.run_budget_usd,
                                   approval_timeout_s=settings.approval_timeout_s),
            workflows=WorkflowService(workflows, spend, registry, streamer, run_budget_usd=settings.run_budget_usd,
                                      approval_timeout_s=settings.approval_timeout_s),
            storewatch=StoreWatchService(settings.generated_dir / "storewatch" / "storewatch.db", gpt=gpt, spend=spend),
            skills=skills,
            decks=DeckService(claude, spend, streamer, skills, DeckChats()),
            sites=SiteService(claude, spend, streamer, SiteStore(settings.sites_dir),
                              browser or ChromeScreenshotter(settings.chrome_path or None), settings.origin),
            tutor_people=TutorPeopleService(settings.generated_dir / "tutor-people", AzurePersonalVoice(
                settings.azure_personal_voice_resource_id, settings.azure_personal_voice_region)),
            tutor=TutorService(claude, spend, streamer,
                               speech or AzureSpeech(settings.azure_speech_key, settings.azure_speech_region,
                                                     settings.azure_speech_resource_id,
                                                     settings.azure_speech_fallback_resource_id)),
            documents=DocumentService(claude, spend, gpt),
            mcp_lab=McpLab(claude, spend, settings.origin, settings.allowed_hosts),
            casework=CaseworkService(gpt, search, spend, settings.casework_dir),
            medassist=medassist,
            medassist_phone=medassist_line,
            reviews=ReviewsService(language, claude, spend),
            aftercare=aftercare,
            token_counter=TokenCounterService(claude, HfTokenizers(settings.generated_dir / "tokenizers")),
            local_embeddings=local_embeddings,
            vectordb=vectordb,
            semantic_cache=SemanticCacheService(PgSemanticCache(settings.pgvector_url), local_embeddings, claude, spend),
            songbird=SongbirdService(claude, spend),
            fitness=FitnessService(claude, spend),
            extraction=ExtractionService(claude, spend, streamer),
            support_desk=SupportDeskService(claude, spend, streamer),
            voice_agent=VoiceAgentService(
                claude, spend,
                AzureSpeechRest(settings.azure_language_endpoint, timeout_s=20.0) if settings.azure_language_endpoint else None,
                LocalTts(ROOT / "examples" / "voice-agent", settings.generated_dir / "voice-agent" / "kokoro",
                         settings.voice_agent_local_tts_port),
                ConvSettings(end_silence_ms=settings.voice_agent_end_silence_ms,
                             eager_threshold=settings.voice_agent_eager_threshold, voice=settings.voice_agent_voice,
                             expressiveness=settings.voice_agent_expressiveness),
                settings.voice_agent_max_conversations, heartbeat_s=settings.heartbeat_s, helpdesk=helpdesk),
            model_failover=ModelFailoverService(
                direct, spend, streamer, history or store_from_settings(settings),  # it routes its own calls
                router,
                Compaction.from_settings(settings), TicketDesk(settings.generated_dir / "model-failover" / "tickets.json"),
                run_budget_usd=settings.run_budget_usd, models=failover_models, limits=Limits.from_settings(settings)),
            research_team=ResearchTeamService(claude, spend, settings.generated_dir, streamer),
            review_passes=ReviewPassesService(claude, spend),
            framework_designer=FrameworkDesignerService(claude, spend),
            at_work=AtWorkService(claude, spend),
            delivery=DeliveryService(claude, spend),
            graphrag=GraphRagService(PgVector(settings.pgvector_url), PgGraph(PgVector(settings.pgvector_url)),
                                     local_embeddings, claude, spend, streamer),
            hotel=HotelService(claude, spend, settings.generated_dir / "hotel" / "hotel.db", hotel_notify.from_settings(
                settings.medassist_sms_endpoint, settings.medassist_sms_sender, settings.hotel_sms_to,
                settings.hotel_email_sender, settings.hotel_email_to)),
            diet=DietService(claude, spend, settings.generated_dir / "diet-memory", streamer),
            deals=DealsService(claude, spend, settings.generated_dir / "deals", streamer),
            teammate=TeammateService(claude, spend, settings.generated_dir / "digital-teammate", streamer),
            code_graph=CodeGraphService(claude, spend, settings.generated_dir / "code-graph"),
            whiteboard=WhiteboardService(claude, spend, imagegen),
            brain=BrainCheckService(claude, spend, settings.generated_dir / "brain-check"),
            scans=ScanService(claude, spend, CoreModel(settings.medical_model, settings.local_url)),
            sovereign_ai=SovereignAIService(claude, spend, locator, lambda: list(MODELS)),
            honeytokens=HoneytokenService(claude, spend, Honeytokens(settings.generated_dir / "honeytokens"),
                                          DEFAULT_MODEL),
            abstention=AbstentionService(claude, spend, DEFAULT_MODEL),
            buddy=BuddyService(team, spend, streamer),
            eval_harness=EvalHarnessService(claude, spend, settings.generated_dir / "eval-harness", lambda: list(MODELS),
                                            streamer, DEFAULT_MODEL),
            pentest=PentestService(claude, spend, settings.pentest_targets, streamer,
                                   store=settings.generated_dir / "pentest" / "targets.json"),
            red_team=RedTeamService(claude, spend, settings.generated_dir / "red-team", streamer),
            tabular=TabularService(claude, spend, settings.generated_dir / "tabular", streamer),
            lora=lora,
            lora_serving=LoraServing(lora, streamer),
            quant_bench=quant_bench,
            history_compression=HistoryCompression(claude, spend, quant_bench, streamer),
            helpdesk=helpdesk,
            kernels=KernelLab(claude, spend, settings.generated_dir / "kernels", lora, streamer),
            software_eras=SoftwareEras(claude, spend),
            otel=otel,
            tracing=TracingLab(otel, settings.port),
            image_to_3d=ImageTo3DService(settings.generated_dir / "image-to-3d", streamer),
            agent_memory=AgentMemoryService(claude, spend, settings.generated_dir / "agent-memory-lab"),
            memory_stores=memory_stores,
            failover=claude,
            planning_patterns=PlanningPatternsService(claude, spend, streamer),
            cognitive_core=CognitiveCoreService(claude, spend, CoreModel(settings.core_model, settings.local_url),
                                                streamer),
            aftercare_phone=AftercarePhone(aftercare, phone, to, settings.aftercare_callback_url, missing, archive,
                                           translate),
            guardrails=GuardrailsService(tools, spend),
            understanding=understanding,
            translate=TranslateService(tools, spend, understanding),
            foundryops=FoundryOpsService(tools, search, spend),
            dataagent=DataAgentService(claude, spend, streamer, settings.generated_dir / "data-agent"),
            genie=GenieService(claude, spend, streamer, [
                GenieSpace(defn, GenieDb(settings.pgvector_url, defn, owner=genie_pool),
                           GenieStore(settings.generated_dir / "genie" / defn.folder, defn))
                for defn in GENIE_SPACES.values()], vectordb, Boards(genie_pool),
                GenieSizes(genie_pool),
                cache=GenieCache(settings.pgvector_url, settings.genie_cache_s, pool=genie_pool),
                at_once=settings.genie_at_once, run_budget_usd=settings.run_budget_usd),
            coding=CodingService(claude, spend, registry, streamer, settings.generated_dir / "coding-agent", gpt=gpt,
                                 memory=memory_stores,
                                 run_budget_usd=settings.run_budget_usd, approval_timeout_s=settings.approval_timeout_s),
            assistant=assistant,
            cowork=CoworkService(assistant, settings.generated_dir / "cowork", Path.home(), [ROOT]),
            software_factory=SoftwareFactoryService(claude, spend, registry, streamer,
                                                    settings.generated_dir / "software-factory", settings, gpt=gpt),
            searchlab=SearchLabService(tools, search, understanding, spend, settings.generated_dir / "search"),
            imagegen=imagegen,
            runs=registry,
            observability=ObservabilityService(calls, spend),
            video_translate=VideoTranslateService(
                AzureSpeechRest(settings.azure_language_endpoint) if settings.azure_language_endpoint else None,
                translate, spend, streamer, settings.generated_dir / "video-translate"),
            control=control,
            control_layer=ControlLayerService(control, claude, spend,
                                              routing=RoutingLog(settings.generated_dir / "assistant" / "routing.jsonl")),
            shop=ShopService(claude, spend, streamer, local_embeddings, settings),
        )


def spoken_date_reader(claude: ClaudeGateway):
    """Turns a spoken date of birth ("the third of March, nineteen eighty") into YYYY-MM-DD, or None. Only reading:
    the phone line compares the result with the record in code."""
    import json
    import re
    from datetime import date

    from .shared import text_of

    schema = {"type": "object", "properties": {"date_of_birth": {"type": ["string", "null"]}},
              "required": ["date_of_birth"], "additionalProperties": False}

    def read(heard: str) -> str | None:
        try:
            r = claude.create(model=DEFAULT_MODEL, max_tokens=60, messages=[{"role": "user", "content": (
                f"Today is {date.today().isoformat()}. A caller was asked for their date of birth and said: \"{heard}\". "
                "Give that date as YYYY-MM-DD, or null if they did not say a whole date.")}],
                output_config={"format": {"type": "json_schema", "schema": schema}})
            value = json.loads(text_of(r)).get("date_of_birth")
        except Exception:  # noqa: BLE001  (no model, a reply that is not JSON): treated as no date
            return None
        return value if isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) else None

    return read
