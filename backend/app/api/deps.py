"""Dependencies the routes ask for: the services, and the two guards every paid call passes."""
from __future__ import annotations

from urllib.parse import urlparse

from fastapi import Depends, Request

from ..container import Container
from ..core.errors import ApiError
from ..gateways.local_embeddings import LocalEmbedder
from ..services.vectordb import VectorDbService
from ..services.semantic_cache import SemanticCacheService
from ..services.songbird import SongbirdService
from ..services.fitness import FitnessService
from ..services.extraction import ExtractionService
from ..services.support_desk import SupportDeskService
from ..services.model_failover import ModelFailoverService
from ..services.voice_agent import VoiceAgentService
from ..services.research_team import ResearchTeamService
from ..services.review_passes import ReviewPassesService
from ..services.framework_designer import FrameworkDesignerService
from ..services.at_work import AtWorkService
from ..services.delivery import DeliveryService
from ..services.graphrag import GraphRagService
from ..services.aftercare import AftercareService
from ..services.aftercare_phone import AftercarePhone
from ..services.code_graph import CodeGraphService
from ..services.deals import DealsService
from ..services.teammate import TeammateService
from ..services.diet import DietService
from ..services.hotel import HotelService
from ..services.brain import BrainCheckService
from ..services.scans import ScanService
from ..services.tabular import TabularService
from ..services.agent_memory import AgentMemoryService
from ..services.image_to_3d import ImageTo3DService
from ..services.lab_failover import FailoverGateway
from ..services.memory_stores import MemoryStores
from ..services.lora import LoraService
from ..services.lora_serving import LoraServing
from ..services.helpdesk import Helpdesk
from ..services.history_compression import HistoryCompression
from ..services.kernels import KernelLab
from ..services.software_eras import SoftwareEras
from ..services.tracing import TracingLab
from ..services.quant_bench import QuantBench
from ..services.whiteboard import WhiteboardService
from ..services.token_counter import TokenCounterService
from ..services.medassist_phone import MedAssistPhone
from ..services.coding import CodingService
from ..services.assistant import AssistantService
from ..services.software_factory import SoftwareFactoryService
from ..services.data_model import VIEWERS, Viewer
from ..services.dataagent import DataAgentService
from ..services.genie import GenieService
from ..services.decks import DeckService
from ..services.foundryops import FoundryOpsService
from ..services.guardrails import GuardrailsService
from ..services.translate import TranslateService
from ..services.searchlab import SearchLabService
from ..services.imagegen import ImageGenService
from ..services.understanding import UnderstandingService
from ..services.documents import DocumentService
from ..services.mcp_lab import McpLab
from ..services.medassist import MedAssistService
from ..services.casework import CaseworkService
from ..services.harness import HarnessService
from ..services.messages import MessagesService
from ..services.observability import ObservabilityService
from ..services.reviews import ReviewsService
from ..services.sites import SiteService
from ..services.tutor import TutorService
from ..services.tutor_people import TutorPeopleService
from ..services.storewatch import StoreWatchService
from ..services.workflows import WorkflowService
from ..services.skills import SkillsService
from ..services.spend import money
from ..services.status import StatusService
from ..services.video_translate import VideoTranslateService
from ..services.planning_patterns import PlanningPatternsService
from ..services.cognitive_core import CognitiveCoreService
from ..services.cowork import CoworkService
from ..services.pentest import PentestService
from ..services.sovereign_ai import SovereignAIService
from ..services.honeytokens import HoneytokenService
from ..services.abstention import AbstentionService
from ..services.eval_harness import EvalHarnessService
from ..services.buddy import BuddyService
from ..services.red_team import RedTeamService
from ..services.shop import ShopService


def container(request: Request) -> Container:
    return request.app.state.container


def status_service(c: Container = Depends(container)) -> StatusService:
    return c.status


def planning_patterns(c: Container = Depends(container)) -> PlanningPatternsService:
    return c.planning_patterns


def cognitive_core(c: Container = Depends(container)) -> CognitiveCoreService:
    return c.cognitive_core


def red_team(c: Container = Depends(container)) -> RedTeamService:
    return c.red_team


def pentest(c: Container = Depends(container)) -> PentestService:
    return c.pentest


def sovereign_ai(c: Container = Depends(container)) -> SovereignAIService:
    return c.sovereign_ai


def honeytokens(c: Container = Depends(container)) -> HoneytokenService:
    return c.honeytokens


def abstention(c: Container = Depends(container)) -> AbstentionService:
    return c.abstention


def eval_harness(c: Container = Depends(container)) -> EvalHarnessService:
    return c.eval_harness


def buddy(c: Container = Depends(container)) -> BuddyService:
    return c.buddy


def messages_service(c: Container = Depends(container)) -> MessagesService:
    return c.messages


def harness_service(c: Container = Depends(container)) -> HarnessService:
    return c.harness


def skills_service(c: Container = Depends(container)) -> SkillsService:
    return c.skills


def deck_service(c: Container = Depends(container)) -> DeckService:
    return c.decks


def site_service(c: Container = Depends(container)) -> SiteService:
    return c.sites


def tutor_service(c: Container = Depends(container)) -> TutorService:
    return c.tutor


def tutor_people(c: Container = Depends(container)) -> TutorPeopleService:
    return c.tutor_people


def document_service(c: Container = Depends(container)) -> DocumentService:
    return c.documents


def mcp_lab(c: Container = Depends(container)) -> McpLab:
    return c.mcp_lab


def casework(c: Container = Depends(container)) -> CaseworkService:
    return c.casework


def medassist(c: Container = Depends(container)) -> MedAssistService:
    return c.medassist


def medassist_phone(c: Container = Depends(container)) -> MedAssistPhone:
    return c.medassist_phone


def reviews(c: Container = Depends(container)) -> ReviewsService:
    return c.reviews


def aftercare(c: Container = Depends(container)) -> AftercareService:
    return c.aftercare


def hotel(c: Container = Depends(container)) -> HotelService:
    return c.hotel


def diet(c: Container = Depends(container)) -> DietService:
    return c.diet


def deals(c: Container = Depends(container)) -> DealsService:
    return c.deals


def teammate(c: Container = Depends(container)) -> TeammateService:
    return c.teammate


def code_graph(c: Container = Depends(container)) -> CodeGraphService:
    return c.code_graph


def whiteboard(c: Container = Depends(container)) -> WhiteboardService:
    return c.whiteboard


def observability(c: Container = Depends(container)) -> ObservabilityService:
    return c.observability


def brain(c: Container = Depends(container)) -> BrainCheckService:
    return c.brain


def scans(c: Container = Depends(container)) -> ScanService:
    return c.scans


def tabular(c: Container = Depends(container)) -> TabularService:
    return c.tabular


def lora(c: Container = Depends(container)) -> LoraService:
    return c.lora


def lora_serving(c: Container = Depends(container)) -> LoraServing:
    return c.lora_serving


def quant_bench(c: Container = Depends(container)) -> QuantBench:
    return c.quant_bench


def kernels(c: Container = Depends(container)) -> KernelLab:
    return c.kernels


def software_eras(c: Container = Depends(container)) -> SoftwareEras:
    return c.software_eras


def tracing(c: Container = Depends(container)) -> TracingLab:
    return c.tracing


def history_compression(c: Container = Depends(container)) -> HistoryCompression:
    return c.history_compression


def helpdesk(c: Container = Depends(container)) -> Helpdesk:
    return c.helpdesk


def image_to_3d(c: Container = Depends(container)) -> ImageTo3DService:
    return c.image_to_3d


def agent_memory(c: Container = Depends(container)) -> AgentMemoryService:
    return c.agent_memory


def memory_stores(c: Container = Depends(container)) -> MemoryStores:
    return c.memory_stores


def lab_failover(c: Container = Depends(container)) -> FailoverGateway:
    return c.failover


def video_translate(c: Container = Depends(container)) -> VideoTranslateService:
    return c.video_translate


def token_counter(c: Container = Depends(container)) -> TokenCounterService:
    return c.token_counter


def local_embeddings(c: Container = Depends(container)) -> LocalEmbedder:
    return c.local_embeddings


def vectordb(c: Container = Depends(container)) -> VectorDbService:
    return c.vectordb


def semantic_cache(c: Container = Depends(container)) -> SemanticCacheService:
    return c.semantic_cache


def songbird(c: Container = Depends(container)) -> SongbirdService:
    return c.songbird


def fitness(c: Container = Depends(container)) -> FitnessService:
    return c.fitness


def extraction(c: Container = Depends(container)) -> ExtractionService:
    return c.extraction


def support_desk(c: Container = Depends(container)) -> SupportDeskService:
    return c.support_desk


def model_failover(c: Container = Depends(container)) -> ModelFailoverService:
    return c.model_failover


def voice_agent(c: Container = Depends(container)) -> VoiceAgentService:
    return c.voice_agent


def research_team(c: Container = Depends(container)) -> ResearchTeamService:
    return c.research_team


def review_passes(c: Container = Depends(container)) -> ReviewPassesService:
    return c.review_passes


def framework_designer(c: Container = Depends(container)) -> FrameworkDesignerService:
    return c.framework_designer


def at_work(c: Container = Depends(container)) -> AtWorkService:
    return c.at_work


def delivery(c: Container = Depends(container)) -> DeliveryService:
    return c.delivery


def graphrag(c: Container = Depends(container)) -> GraphRagService:
    return c.graphrag


def aftercare_phone(c: Container = Depends(container)) -> AftercarePhone:
    return c.aftercare_phone


def guardrails(c: Container = Depends(container)) -> GuardrailsService:
    return c.guardrails


def understanding(c: Container = Depends(container)) -> UnderstandingService:
    return c.understanding


def imagegen(c: Container = Depends(container)) -> ImageGenService:
    return c.imagegen


def searchlab(c: Container = Depends(container)) -> SearchLabService:
    return c.searchlab


def translate(c: Container = Depends(container)) -> TranslateService:
    return c.translate


def foundryops(c: Container = Depends(container)) -> FoundryOpsService:
    return c.foundryops


def dataagent(c: Container = Depends(container)) -> DataAgentService:
    return c.dataagent


def genie(c: Container = Depends(container)) -> GenieService:
    return c.genie


def storewatch(c: Container = Depends(container)) -> StoreWatchService:
    return c.storewatch


def workflows(c: Container = Depends(container)) -> WorkflowService:
    return c.workflows


def coding(c: Container = Depends(container)) -> CodingService:
    return c.coding


def assistant(c: Container = Depends(container)) -> AssistantService:
    return c.assistant


def software_factory(c: Container = Depends(container)) -> SoftwareFactoryService:
    return c.software_factory


def data_viewer(request: Request) -> Viewer:
    """Who is signed in to the data agent, and so which company's rows every query is limited to.

    The lab has no sign-in, so the page names a person in the x-lab-user header and this looks them up in a fixed
    directory. In a product this is where the verified session or token is read; the company comes from there,
    never from the request body or from the model.
    """
    viewer = VIEWERS.get(request.headers.get("x-lab-user", ""))
    if not viewer:
        raise ApiError(401, "not_signed_in", "Choose who is signed in: the data agent only answers for one company at a time.")
    return viewer


def require_lab_page(request: Request, c: Container = Depends(container)) -> None:
    """Only the lab's own pages may spend your credit.

    The Host check blocks DNS-rebinding tricks. The custom header forces a CORS preflight,
    which this server never approves, so other websites cannot make your browser call the API.
    """
    hosts = c.settings.allowed_hosts
    origin = request.headers.get("origin")
    if (request.headers.get("host") not in hosts
            or (origin and urlparse(origin).netloc not in hosts)
            or request.headers.get("x-llm-lab") != "1"):
        raise ApiError(403, "forbidden", "API calls are only accepted from the lab pages on this server.")


def require_budget(c: Container = Depends(container)) -> None:
    if c.spend.over_budget:
        raise ApiError(429, "budget_exceeded",
                       f"This session has spent about {money(c.spend.spent_usd)}, which reached the "
                       f"{money(c.spend.budget_usd)} budget. Restart the server with a higher --budget to continue.")


def shop(c: Container = Depends(container)) -> ShopService:
    if c.shop is None:
        raise ApiError(503, "unavailable", "The shop is not set up in this server.")
    return c.shop


def cowork(c: Container = Depends(container)) -> CoworkService:
    if c.cowork is None:
        raise ApiError(503, "not_configured", "Cowork is not set up on this server.")
    return c.cowork
